import { portfolioAfterSave } from "./portfolio-review.ts";
import {
  activeOwner,
  conflict,
  evidenceValues,
  filters,
  invalid,
  missing,
  requireProfileId,
  validated,
} from "./model.ts";
import type { ProfileDraft, ProfileDraftInput, ProfileFields, SearchProfile } from "./model.ts";
export type { ProfileDraft, ProfileDraftInput, SearchProfile } from "./model.ts";
export { readOwnedCv, type OwnedCv } from "./cv.ts";

type Row = {
  id: string;
  revision: number;
  data_json: string;
  visibility: ProfileFields["visibility"];
  contact_allowed: number;
  public_portfolio_at: string | null;
};
const draft = (row: Row): ProfileDraft => ({
  ...(JSON.parse(row.data_json) as ProfileFields),
  id: row.id,
  revision: row.revision,
  visibility: row.visibility,
  contactAllowed: !!row.contact_allowed,
  publishPublic: row.visibility === "visible" && !!row.public_portfolio_at,
});
export async function readOwnProfile(env: Env, userId: string): Promise<ProfileDraft | null> {
  const row = await env.DB.prepare(
    `SELECT * FROM professional_profile WHERE user_id=? AND removal_id IS NULL AND ${activeOwner}`,
  )
    .bind(userId)
    .first<Row>();
  return row ? draft(row) : null;
}
export async function saveOwnProfile(
  env: Env,
  userId: string,
  revision: number,
  input: ProfileDraftInput,
): Promise<ProfileDraft> {
  if (!Number.isSafeInteger(revision) || revision < 0) throw invalid("Revisa la revisión del perfil.");
  const expectedId = revision === 0 ? null : requireProfileId(input?.expectedProfileId);
  if (revision === 0 && input?.expectedProfileId != null) throw conflict();
  const p = validated(input);
  if (input.publishPublic === true && p.visibility !== "visible")
    throw invalid("Activa la visibilidad del perfil antes de publicar tu portafolio.");
  const { publishPublic: _legacy, ...profileData } = p;
  const withdraw = p.visibility !== "visible" || input.publishPublic === false;
  const nonce = crypto.randomUUID(),
    id = crypto.randomUUID(),
    now = new Date().toISOString();
  const values = [
    p.visibility,
    Number(p.contactAllowed),
    JSON.stringify(profileData),
    JSON.stringify(filters(p)),
    nonce,
    now,
  ];
  const write =
    revision === 0
      ? env.DB.prepare(
          `INSERT INTO professional_profile
    (id,user_id,revision,visibility,contact_allowed,data_json,filters_json,mutation_id,updated_at,created_at)
    SELECT ?,?,1,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM user WHERE id=? AND status='active' AND emailVerified=1)
    ON CONFLICT(user_id) DO NOTHING RETURNING *`,
        ).bind(id, userId, ...values, now, userId)
      : env.DB.prepare(
          `UPDATE professional_profile SET revision=revision+1,visibility=?,contact_allowed=?,data_json=?,filters_json=?,mutation_id=?,updated_at=?,
      public_portfolio_at=CASE WHEN ? THEN NULL ELSE public_portfolio_at END
      WHERE user_id=? AND id=? AND revision=? AND removal_id IS NULL AND ${activeOwner} RETURNING *`,
        ).bind(
          ...values,
          Number(withdraw),
          userId,
          expectedId,
          revision,
        );
  const [updated] = await env.DB.batch<Row>([
    write,
    ...(revision > 0 ? portfolioAfterSave(env, userId, nonce, withdraw, now) : []),
    env.DB.prepare(
      `INSERT INTO audit_event(id,actor_id,action,entity_type,entity_id,at)
       SELECT ?,user_id,'profile.minimum_reached','profile',id,? FROM professional_profile p
       WHERE user_id=? AND mutation_id=? AND ?=1 AND NOT EXISTS(
         SELECT 1 FROM audit_event e WHERE e.entity_type='profile' AND e.entity_id=p.id AND e.action='profile.minimum_reached')`,
    ).bind(
      crypto.randomUUID(),
      now,
      userId,
      nonce,
      Number(Boolean(p.displayName && p.primaryRole && p.skills.length)),
    ),
    env.DB.prepare(
      `UPDATE profile_evidence SET invalidated_at=?,consent=0 WHERE invalidated_at IS NULL
      AND profile_id=(SELECT id FROM professional_profile WHERE mutation_id=? AND user_id=?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) v WHERE v.value->>'field'=profile_evidence.field
        AND v.value->>'value'=profile_evidence.value AND v.value->>'snapshot'=profile_evidence.snapshot)`,
    ).bind(now, nonce, userId, JSON.stringify(evidenceValues(p))),
    env.DB.prepare(
      `INSERT INTO audit_event(id,actor_id,action,entity_type,entity_id,at)
      SELECT ?,user_id,?,'profile',id,? FROM professional_profile WHERE user_id=? AND mutation_id=?`,
    ).bind(
      crypto.randomUUID(),
      revision === 0
        ? "profile.created." + p.visibility
        : "profile.saved." + p.visibility + (p.contactAllowed ? ".contact" : ".closed"),
      now,
      userId,
      nonce,
    ),
  ]);
  if (!updated.results[0]) throw conflict();
  return draft(updated.results[0]);
}
export type SearchableProfileProjectionRow = Row & { evidence_json: string };
export const searchableProfileProjection = `p.*, (SELECT json_group_array(json_object('field',CASE WHEN e.field='projects' THEN 'projects.'||json_extract(e.snapshot,'$.id') ELSE e.field END,'value',e.value,'scope',e.scope,'verifiedAt',e.verified_at))
  FROM profile_evidence e WHERE e.profile_id=p.id AND e.consent=1 AND e.invalidated_at IS NULL
  AND (e.field<>'projects' OR json_extract(p.data_json,'$.shareProjects')=1)
  AND (e.field<>'links' OR json_extract(p.data_json,'$.shareLinks')=1)) AS evidence_json`;
export function projectSearchableProfile(row: SearchableProfileProjectionRow): SearchProfile {
  const p = draft(row);
  return {
    id: p.id,
    displayName: p.displayName,
    primaryRole: p.primaryRole,
    level: p.level,
    skills: p.skills,
    languages: p.languages,
    availableFrom: p.availableFrom,
    timeZone: p.timeZone,
    modalities: p.modalities,
    contactAllowed: p.contactAllowed,
    links: p.shareLinks ? p.links : [],
    projects: p.shareProjects ? p.projects : [],
    evidence: JSON.parse(row.evidence_json),
  };
}
export async function readSearchableProfiles(env: Env, profileIds: string[]): Promise<SearchProfile[]> {
  if (!profileIds.length) return [];
  const rows = await env.DB.prepare(
    `SELECT ${searchableProfileProjection} FROM json_each(?) requested
    JOIN searchable_profile_fields s ON s.profile_id=requested.value JOIN professional_profile p ON p.id=s.profile_id ORDER BY requested.key`,
  )
    .bind(JSON.stringify(profileIds))
    .all<SearchableProfileProjectionRow>();
  return rows.results.map(projectSearchableProfile);
}
export async function readSearchableProfile(env: Env, profileId: string): Promise<SearchProfile | null> {
  return (await readSearchableProfiles(env, [profileId]))[0] ?? null;
}
export async function previewOwnProfile(env: Env, userId: string): Promise<SearchProfile> {
  const row = await env.DB.prepare(
    `SELECT ${searchableProfileProjection} FROM professional_profile p JOIN user u ON u.id=p.user_id
    WHERE p.user_id=? AND p.removal_id IS NULL AND u.emailVerified=1 AND u.status='active'`,
  )
    .bind(userId)
    .first<SearchableProfileProjectionRow>();
  if (!row) throw missing();
  return projectSearchableProfile(row);
}
export async function readProfileContactTarget(
  env: Env,
  profileId: string,
): Promise<{ userId: string; email: string } | null> {
  return env.DB.prepare(
    `SELECT u.id AS userId,u.email FROM searchable_profile_fields s JOIN professional_profile p ON s.profile_id=p.id
    JOIN user u ON u.id=p.user_id WHERE p.id=? AND p.contact_allowed=1`,
  )
    .bind(profileId)
    .first();
}
