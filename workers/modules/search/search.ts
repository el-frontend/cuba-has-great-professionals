import { z } from "zod";
import type { Actor } from "../../auth/actor.ts";
import {
  companyMembership, readCompanyAccess, readCompanyAccessByUser, verifiedCompanyMembership,
  type CompanyAccess, type CompanyStatus,
} from "../companies/access.ts";
import {
  projectSearchableProfile, searchableProfileProjection, type SearchableProfileProjectionRow, type SearchProfile,
} from "../profiles/profiles.ts";
import {
  foldText, foldTextSql, normalizeSearchTimeZone, searchCriteriaSchema, type SearchCriteria, type SearchCriterion,
} from "./criteria.ts";

export class SearchError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const notFound = () => new SearchError(404, "not_found", "No encontramos este recurso.");
const forbidden = () => new SearchError(403, "forbidden", "Solo las empresas verificadas pueden consultar talento.");
const invalid = (message: string) => new SearchError(400, "invalid_input", message);

function verified<T extends { status: CompanyStatus }>(access: T | null | undefined): T {
  if (!access) throw notFound();
  if (access.status !== "verified") throw forbidden();
  return access;
}

export async function requireTalentAccess(env: Env, actor: Actor, orgId: string): Promise<CompanyAccess> {
  return verified(await readCompanyAccess(env, actor, orgId));
}

async function checkCurrentAccess(env: Env, access: CompanyAccess) {
  verified(await readCompanyAccessByUser(env, access.userId, access.orgId));
}

export const searchPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
});
export type SearchPage = z.input<typeof searchPageSchema>;
export type CompanyTalent = { profile: SearchProfile; saved: boolean };
type EvidenceStatus = "match" | "mismatch" | "unknown";
type Filter = SearchCriterion & { required: boolean };
export type SearchEvidence = Filter & { status: EvidenceStatus };
export type SearchResult = CompanyTalent & { evidence: SearchEvidence[] };
export type SearchResults = { complete: SearchResult[]; partial: SearchResult[]; nextCursor: string | null };
export type SavedProfiles = { items: CompanyTalent[]; nextCursor: string | null };

function pageOptions(page: SearchPage) {
  const parsed = searchPageSchema.safeParse(page);
  if (!parsed.success) throw invalid("Revisa el cursor y el tamaño de página.");
  return parsed.data;
}

const positionSchema = z.tuple([z.union([z.literal(0), z.literal(1)]), z.number().int().min(0).max(20), z.uuid()]);
type Position = z.output<typeof positionSchema>;
type CursorScope = readonly unknown[];
const encoder = new TextEncoder();

function base64Url(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (byte) => byte.charCodeAt(0));
}

async function cursorKey(env: Env) {
  const secret = encoder.encode(JSON.stringify(["talent-pagination-v1", env.BETTER_AUTH_SECRET]));
  const key = await crypto.subtle.digest("SHA-256", secret);
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function cursorParameters(scope: CursorScope, iv: Uint8Array<ArrayBuffer>) {
  return { name: "AES-GCM", iv, additionalData: encoder.encode(JSON.stringify(scope)) };
}

async function encodeCursor(env: Env, scope: CursorScope, position: Position): Promise<string> {
  // A row can lose visibility after ranking. Encrypt the advance position so we
  // can still paginate without disclosing the row ID or score.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(position));
  const encrypted = await crypto.subtle.encrypt(cursorParameters(scope, iv), await cursorKey(env), plaintext);
  const bytes = new Uint8Array(iv.length + encrypted.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(encrypted), iv.length);
  return base64Url(bytes);
}

async function decodeCursor(env: Env, scope: CursorScope, cursor?: string): Promise<Position | null> {
  if (cursor === undefined) return null;
  try {
    const bytes = fromBase64Url(cursor);
    if (bytes.length > 28 && base64Url(bytes) === cursor) {
      const iv = bytes.slice(0, 12);
      const payload = await crypto.subtle.decrypt(cursorParameters(scope, iv), await cursorKey(env), bytes.slice(12));
      return positionSchema.parse(JSON.parse(new TextDecoder().decode(payload)));
    }
  } catch {}
  throw invalid("El cursor de esta página no es válido.");
}

const membership = verifiedCompanyMembership("?1", "?2");
const visible = "EXISTS (SELECT 1 FROM searchable_profile_fields WHERE profile_id=?3)";

type TalentProjectionRow = { status: CompanyStatus; saved: 0 | 1 } &
  (SearchableProfileProjectionRow | { id: null });

async function readTalentProjection(
  env: Env, access: CompanyAccess, ids: string[], savedOnly = false,
): Promise<CompanyTalent[]> {
  // Return the membership state even when the requested page has no visible
  // profiles. The membership, profile consent and saved relation share a snapshot.
  const { results } = await env.DB.prepare(`
    WITH current_access AS (
      SELECT o.status FROM organization o
      WHERE o.id=?1 AND ${companyMembership("?1", "?2")}
    ), scoped_profiles AS (
      SELECT requested.key AS ordinal, ${searchableProfileProjection},
        (saved.profile_id IS NOT NULL) AS saved
      FROM current_access
      JOIN json_each(?3) requested ON current_access.status='verified'
      JOIN searchable_profile_fields field ON field.profile_id=requested.value
      JOIN professional_profile p ON p.id=field.profile_id
      LEFT JOIN saved_profile saved ON saved.org_id=?1 AND saved.profile_id=p.id
      WHERE ?4=0 OR saved.profile_id IS NOT NULL
    )
    SELECT current_access.status, scoped_profiles.*
    FROM current_access LEFT JOIN scoped_profiles ON 1=1
    ORDER BY scoped_profiles.ordinal
  `).bind(access.orgId, access.userId, JSON.stringify(ids), Number(savedOnly)).all<TalentProjectionRow>();
  verified(results[0]);
  return results.flatMap((row) => row.id === null ? [] : [{
    profile: projectSearchableProfile(row), saved: row.saved === 1,
  }]);
}

async function sqlFilters(env: Env, access: CompanyAccess, filters: Filter[]) {
  const aliases = new Map<string, Set<string>>();
  for (const filter of filters) {
    if (filter.kind === "time_zone") aliases.set(filter.value, new Set([filter.value.toLowerCase()]));
  }
  if (!aliases.size) return filters;

  // Old profiles store the spelling selected by the professional. Resolve
  // each visible spelling once with the same IANA rules used for criteria.
  const { results } = await env.DB.prepare(`
    SELECT DISTINCT lower(time_zone) AS zone FROM searchable_profile_fields
    WHERE time_zone IS NOT NULL AND ${membership}
  `).bind(access.orgId, access.userId).all<{ zone: string }>();
  for (const { zone } of results) {
    const primary = normalizeSearchTimeZone(zone);
    if (primary) aliases.get(primary)?.add(zone);
  }
  return filters.map((filter) => filter.kind === "time_zone"
    ? { ...filter, aliases: [...(aliases.get(filter.value) ?? [])] } : filter);
}

const profileText = foldTextSql(`json_extract(p.data_json, '$.displayName') || char(10) ||
  f.primary_role || char(10) ||
  COALESCE((SELECT group_concat(value, char(10)) FROM json_each(f.skills_json)), '') || char(10) ||
  CASE WHEN json_extract(p.data_json, '$.shareProjects')=1 THEN COALESCE((
    SELECT group_concat(
      (project.value->>'name') || char(10) || (project.value->>'contribution') || char(10) ||
        (project.value->>'outcome') || char(10) ||
        COALESCE((SELECT group_concat(value, char(10)) FROM json_each(project.value->'technologies')), ''),
      char(10))
    FROM json_each(p.data_json, '$.projects') project
  ), '') ELSE '' END`);

const searchSql = `
  WITH criteria AS (
    SELECT value->>'kind' AS kind, value->>'value' AS expected, value->>'required' AS required,
      value->'aliases' AS aliases
    FROM json_each(?3)
  ), evaluated AS (
    SELECT f.profile_id, c.required,
      CASE c.kind
        WHEN 'role' THEN CASE WHEN f.primary_role=c.expected THEN 'match'
          WHEN NULLIF(f.primary_role, '') IS NULL THEN 'unknown' ELSE 'mismatch' END
        WHEN 'level' THEN CASE WHEN f.level=c.expected THEN 'match'
          WHEN f.level IS NULL THEN 'unknown' ELSE 'mismatch' END
        WHEN 'skill' THEN CASE WHEN EXISTS (
          SELECT 1 FROM json_each(f.skills_json) WHERE value=c.expected
        ) THEN 'match' ELSE 'unknown' END
        WHEN 'language' THEN CASE WHEN EXISTS (
          SELECT 1 FROM json_each(f.languages_json) WHERE value->>'code'=c.expected
        ) THEN 'match' ELSE 'unknown' END
        WHEN 'available_by' THEN CASE WHEN f.available_from<=c.expected THEN 'match'
          WHEN f.available_from IS NULL THEN 'unknown' ELSE 'mismatch' END
        WHEN 'time_zone' THEN CASE WHEN EXISTS (
          SELECT 1 FROM json_each(c.aliases) WHERE value=lower(f.time_zone)
        ) THEN 'match' WHEN f.time_zone IS NULL THEN 'unknown' ELSE 'mismatch' END
        WHEN 'modality' THEN CASE WHEN EXISTS (
          SELECT 1 FROM json_each(f.modalities_json) WHERE value=c.expected
        ) THEN 'match' WHEN COALESCE(json_array_length(f.modalities_json), 0)=0 THEN 'unknown' ELSE 'mismatch' END
        ELSE 'unknown'
      END AS state
    FROM searchable_profile_fields f
    JOIN professional_profile p ON p.id=f.profile_id
    LEFT JOIN criteria c ON 1=1
    WHERE ${membership} AND NOT EXISTS (
      SELECT 1 FROM json_each(?4) token WHERE instr(${profileText}, token.value)=0
    )
  ), ranked AS (
    SELECT profile_id,
      MAX(CASE WHEN required=1 AND state='unknown' THEN 1 ELSE 0 END) AS partial,
      SUM(CASE WHEN required=0 AND state='match' THEN 1 ELSE 0 END) AS score
    FROM evaluated GROUP BY profile_id
    HAVING MAX(CASE WHEN required=1 AND state='mismatch' THEN 1 ELSE 0 END)=0
  )
  SELECT r.profile_id, r.partial, r.score
  FROM ranked r WHERE (r.partial, -r.score, r.profile_id) > (?5, ?6, ?7)
  ORDER BY r.partial, r.score DESC, r.profile_id LIMIT ?8`;

function compare(actual: string | null, expected: string): EvidenceStatus {
  return !actual ? "unknown" : actual === expected ? "match" : "mismatch";
}

function evaluate(profile: SearchProfile, { kind, value }: SearchCriterion): EvidenceStatus {
  switch (kind) {
    case "role": return compare(profile.primaryRole.toLowerCase(), value);
    case "level": return compare(profile.level, value);
    case "skill": return profile.skills.some((skill) => skill.toLowerCase() === value) ? "match" : "unknown";
    case "language": return profile.languages.some(({ code }) => code === value) ? "match" : "unknown";
    case "available_by": return !profile.availableFrom ? "unknown" : profile.availableFrom <= value ? "match" : "mismatch";
    case "time_zone": return !profile.timeZone ? "unknown"
      : normalizeSearchTimeZone(profile.timeZone) === value ? "match" : "mismatch";
    case "modality": return profile.modalities.some((modality) => modality === value) ? "match"
      : profile.modalities.length ? "mismatch" : "unknown";
  }
}

function matchesText(profile: SearchProfile, tokens: string[]): boolean {
  if (!tokens.length) return true;
  const visibleText = foldText([
    profile.displayName,
    profile.primaryRole.toLowerCase(),
    ...profile.skills.map((skill) => skill.toLowerCase()),
    ...profile.projects.flatMap(({ name, contribution, outcome, technologies }) =>
      [name, contribution, outcome, ...technologies]),
  ].join("\n"));
  return tokens.every((token) => visibleText.includes(token));
}

type RankedRow = { profile_id: string; partial: 0 | 1; score: number };

export async function searchProfiles(
  env: Env, access: CompanyAccess, criteria: SearchCriteria, page: SearchPage = {},
): Promise<SearchResults> {
  await checkCurrentAccess(env, access);
  const parsed = searchCriteriaSchema.safeParse(criteria);
  if (!parsed.success) throw invalid("Revisa los criterios de búsqueda.");
  const { required, preferred, q } = parsed.data;
  const filters: Filter[] = [
    ...required.map((criterion) => ({ ...criterion, required: true })),
    ...preferred.map((criterion) => ({ ...criterion, required: false })),
  ];
  const { cursor, limit } = pageOptions(page);
  const scope = ["search", access.orgId, access.userId, limit, required, preferred, q];
  const position = await decodeCursor(env, scope, cursor);
  const tokens = q?.split(" ") ?? [];
  const criteriaJson = JSON.stringify(await sqlFilters(env, access, filters));
  const { results } = await env.DB.prepare(searchSql).bind(
    access.orgId, access.userId, criteriaJson, tokens.length ? JSON.stringify(tokens) : null,
    position?.[0] ?? -1, -(position?.[1] ?? 0), position?.[2] ?? "", limit + 1,
  ).all<RankedRow>();
  const rows = results.slice(0, limit);
  const last = rows.at(-1);
  const nextCursor = last && results.length > limit
    ? await encodeCursor(env, scope, [last.partial, last.score, last.profile_id]) : null;
  const talent = await readTalentProjection(env, access, rows.map(({ profile_id }) => profile_id));
  const complete: SearchResult[] = [];
  const partial: SearchResult[] = [];

  // Visibility and criteria may change between ranking and reading the visible projection.
  for (const { profile, saved } of talent) {
    if (!matchesText(profile, tokens)) continue;
    const evidence = filters.map((criterion) => ({ ...criterion, status: evaluate(profile, criterion) }));
    if (evidence.some(({ required, status }) => required && status === "mismatch")) continue;
    const bucket = evidence.some(({ required, status }) => required && status === "unknown") ? partial : complete;
    bucket.push({ profile, evidence, saved });
  }
  return { complete, partial, nextCursor };
}

export async function readCompanyTalent(env: Env, access: CompanyAccess, profileId: string): Promise<CompanyTalent> {
  const [talent] = await readTalentProjection(env, access, [profileId]);
  if (!talent) throw notFound();
  return talent;
}

export async function listSavedProfiles(env: Env, access: CompanyAccess, page: SearchPage = {}): Promise<SavedProfiles> {
  await checkCurrentAccess(env, access);
  const { limit, cursor } = pageOptions(page);
  const scope = ["saved", access.orgId, access.userId, limit];
  const position = await decodeCursor(env, scope, cursor);
  const { results } = await env.DB.prepare(`
    SELECT s.profile_id FROM saved_profile s
    JOIN searchable_profile_fields f ON f.profile_id=s.profile_id
    WHERE s.org_id=?1 AND ${membership} AND s.profile_id>?3
    ORDER BY s.profile_id LIMIT ?4
  `).bind(access.orgId, access.userId, position?.[2] ?? "", limit + 1).all<{ profile_id: string }>();
  const ids = results.slice(0, limit).map(({ profile_id }) => profile_id);
  const last = ids.at(-1);
  const nextCursor = last && results.length > limit ? await encodeCursor(env, scope, [0, 0, last]) : null;
  const items = await readTalentProjection(env, access, ids, true);
  return { items, nextCursor };
}

async function changeSaved(env: Env, access: CompanyAccess, profileId: string, save: boolean): Promise<void> {
  await checkCurrentAccess(env, access);
  const eligible = `${membership} AND ${visible}`;
  const now = new Date().toISOString();
  const scope = [access.orgId, access.userId, profileId] as const;
  const mutation = save ? env.DB.prepare(`
    INSERT INTO saved_profile (org_id, profile_id, saved_at)
    SELECT ?1, ?3, ?4 WHERE ${eligible}
    ON CONFLICT (org_id, profile_id) DO NOTHING
  `).bind(...scope, now) : env.DB.prepare(`
    DELETE FROM saved_profile WHERE org_id=?1 AND profile_id=?3 AND ${eligible}
  `).bind(...scope);
  const [, , target] = await env.DB.batch([
    mutation,
    env.DB.prepare(`
      INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
      SELECT ?, ?, ?, 'professional_profile', ?, ? WHERE changes()=1
    `).bind(crypto.randomUUID(), access.userId, save ? "search.profile.saved" : "search.profile.unsaved", profileId, now),
    env.DB.prepare(`SELECT 1 WHERE ${eligible}`).bind(...scope),
  ]);
  if (!target.results.length) {
    await checkCurrentAccess(env, access);
    throw notFound();
  }
}

export function saveProfile(env: Env, access: CompanyAccess, profileId: string): Promise<void> {
  return changeSaved(env, access, profileId, true);
}

export function unsaveProfile(env: Env, access: CompanyAccess, profileId: string): Promise<void> {
  return changeSaved(env, access, profileId, false);
}
