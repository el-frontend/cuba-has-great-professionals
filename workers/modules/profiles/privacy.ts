import { isOperator, type Actor } from "../../auth/actor.ts";
import { readOwnProfile } from "./profiles.ts";
import {
  activeOwner,
  conflict,
  evidenceValues,
  ProfileError,
  forbidden,
  invalid,
  missing,
  requireProfileId,
} from "./model.ts";

const activeOperator =
  "EXISTS(SELECT 1 FROM platform_operator o JOIN user u ON u.id=o.user_id WHERE o.user_id=? AND u.emailVerified=1 AND u.status='active')";
type EvidenceInput = { field: string; value: string; scope: string; profileRevision: number };
export async function recordProfileEvidence(
  env: Env,
  actor: Actor,
  profileId: string,
  input: EvidenceInput,
): Promise<{ id: string }> {
  if (!(await isOperator(env, actor))) throw forbidden();
  const scope = typeof input.scope === "string" ? input.scope.trim() : "";
  if (!scope || scope.length > 600) throw invalid("Describe qué se comprobó en un máximo de 600 caracteres.");
  const target = await env.DB.prepare(
    `SELECT user_id FROM professional_profile WHERE id=? AND removal_id IS NULL AND ${activeOwner}`,
  )
    .bind(profileId)
    .first<string>("user_id");
  const profile = target ? await readOwnProfile(env, target) : null;
  if (!profile) throw missing();
  if (profile.id !== profileId || profile.revision !== input.profileRevision) throw conflict();
  const matches = evidenceValues(profile).filter(
    (v) =>
      v.field === input.field &&
      (v.value === input.value || (v.projectId !== undefined && v.projectId === input.value)),
  );
  if (input.field === "projects" && matches.length > 1)
    throw invalid("Varios proyectos comparten esa URL. Usa el identificador del proyecto.");
  const match = matches[0];
  if (!match) throw invalid("Selecciona un dato presente en la revisión actual.");
  const id = crypto.randomUUID(),
    now = new Date().toISOString();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO profile_evidence(id,profile_id,field,value,snapshot,scope,verified_at,operator_id)
      SELECT ?,id,?,?,?,?,?,? FROM professional_profile WHERE id=? AND revision=? AND removal_id IS NULL AND ${activeOwner} AND ${activeOperator} RETURNING id`,
    ).bind(
      id,
      match.field,
      match.value,
      match.snapshot,
      scope,
      now,
      actor.userId,
      profileId,
      input.profileRevision,
      actor.userId,
    ),
    env.DB.prepare(
      `INSERT INTO audit_event SELECT ?,?,'profile.evidence.verified','profile_evidence',id,? FROM profile_evidence WHERE id=?`,
    ).bind(crypto.randomUUID(), actor.userId, now, id),
  ]);
  if (!inserted.results.length) throw conflict();
  return { id };
}
export async function consentEvidence(env: Env, userId: string, id: string, consent: boolean) {
  if (typeof consent !== "boolean") throw invalid("Indica el permiso de la comprobación.");
  const [changed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE profile_evidence SET consent=? WHERE id=? AND invalidated_at IS NULL AND profile_id=(
      SELECT id FROM professional_profile WHERE user_id=? AND removal_id IS NULL AND ${activeOwner}) RETURNING id`,
    ).bind(Number(consent), id, userId),
    env.DB.prepare("INSERT INTO audit_event SELECT ?,?,?,'profile_evidence',?,? WHERE changes()=1").bind(
      crypto.randomUUID(),
      userId,
      consent ? "profile.evidence.shared" : "profile.evidence.hidden",
      id,
      new Date().toISOString(),
    ),
  ]);
  if (!changed.results.length) throw missing();
}
export async function readPrivacy(env: Env, userId: string) {
  const [evidence, removal] = await env.DB.batch([
    env.DB.prepare(
      `SELECT e.id,e.field,e.value,e.scope,e.verified_at AS verifiedAt,e.consent,
        CASE WHEN e.field='projects' THEN json_extract(e.snapshot,'$.name') END AS projectName FROM profile_evidence e
      JOIN professional_profile ON professional_profile.id=e.profile_id WHERE user_id=? AND removal_id IS NULL AND invalidated_at IS NULL AND ${activeOwner} ORDER BY verified_at DESC`,
    ).bind(userId),
    env.DB.prepare(
      `SELECT r.id,r.requested_at AS requestedAt FROM professional_profile JOIN profile_removal r ON r.id=removal_id WHERE user_id=? AND ${activeOwner}`,
    ).bind(userId),
  ]);
  return {
    evidence: evidence.results as {
      id: string;
      field: string;
      value: string;
      scope: string;
      projectName: string | null;
      verifiedAt: string;
      consent: number;
    }[],
    removal: removal.results[0] as { id: string; requestedAt: string } | undefined,
  };
}
export async function requestProfileRemoval(
  env: Env,
  userId: string,
  now: Date,
  expectedProfileId: string,
): Promise<{ id: string }> {
  requireProfileId(expectedProfileId);
  const id = crypto.randomUUID(),
    at = now.toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO profile_removal(id,profile_id,requested_at) SELECT ?,id,? FROM professional_profile WHERE user_id=? AND id=? AND removal_id IS NULL AND ${activeOwner}
      ON CONFLICT(profile_id) DO NOTHING`,
    ).bind(id, at, userId, expectedProfileId),
    env.DB.prepare(
      `UPDATE professional_profile SET removal_id=?,visibility='paused',contact_allowed=0,cv_id=NULL,cv_version=cv_version+1,public_portfolio_at=NULL,
      revision=revision+1,updated_at=? WHERE user_id=? AND EXISTS(SELECT 1 FROM profile_removal WHERE profile_id=professional_profile.id AND id=?)`,
    ).bind(id, at, userId, id),
    env.DB.prepare(`UPDATE portfolio_review SET status='withdrawn', decided_at=?
      WHERE status='pending' AND profile_id=(SELECT profile_id FROM profile_removal WHERE id=?)`).bind(at, id),
    env.DB.prepare(`UPDATE portfolio_review SET withdrawn_at=? WHERE id=(
      SELECT review_id FROM portfolio_publication WHERE profile_id=(SELECT profile_id FROM profile_removal WHERE id=?))`).bind(at, id),
    env.DB.prepare(`DELETE FROM portfolio_publication WHERE profile_id=(SELECT profile_id FROM profile_removal WHERE id=?)`).bind(id),
    env.DB.prepare(
      "UPDATE profile_document SET state='detached' WHERE state='current' AND profile_id=(SELECT profile_id FROM profile_removal WHERE id=?)",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO audit_event SELECT ?,?,'profile.removal.requested','profile_removal',id,? FROM profile_removal WHERE id=?",
    ).bind(crypto.randomUUID(), userId, at, id),
    env.DB.prepare(
      `SELECT removal_id AS id FROM professional_profile WHERE user_id=? AND id=? AND removal_id IS NOT NULL AND ${activeOwner}`,
    ).bind(userId, expectedProfileId),
  ]);
  const row = results.at(-1)?.results[0] as { id: string } | undefined;
  if (!row) throw conflict();
  return row;
}
const pendingContactReports = `SELECT 1 FROM contact_thread t JOIN contact_report c ON c.thread_id=t.id
  WHERE t.profile_id=profile_removal.profile_id AND c.status='pending'`;

const casesWithSharedMaterials = `SELECT DISTINCT evaluation_case.id
  FROM evaluation_case JOIN evaluation_material ON evaluation_material.case_id = evaluation_case.id
  WHERE evaluation_case.candidate_profile_id = profile_removal.profile_id
    AND evaluation_case.participation = 'accepted' AND evaluation_material.state IN ('reserved', 'available')`;

export async function listRemovals(env: Env, actor: Actor) {
  if (!(await isOperator(env, actor))) throw forbidden();
  return (
    await env.DB.prepare(
      `SELECT id,requested_at AS requestedAt,resolved_at AS resolvedAt,
    (SELECT count(*) FROM profile_document d WHERE d.profile_id=profile_removal.profile_id) AS pendingDocuments,
    EXISTS (${pendingContactReports}) AS hasPendingContactReport,
    (SELECT json_group_array(id) FROM (${casesWithSharedMaterials})) AS evaluation_case_ids
    FROM profile_removal ORDER BY (resolved_at IS NOT NULL), requested_at`,
    ).all<{ id: string; requestedAt: string; resolvedAt: string | null; pendingDocuments: number; hasPendingContactReport: number; evaluation_case_ids: string }>()
  ).results.map(({ evaluation_case_ids, ...row }) => ({ ...row, evaluationCaseIds: JSON.parse(evaluation_case_ids) as string[] }));
}
export async function resolveProfileRemoval(env: Env, actor: Actor, id: string, confirmedEvaluationMaterials = false) {
  if (!(await isOperator(env, actor))) throw forbidden();
  const now = new Date().toISOString();
  const [changed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE profile_removal SET resolved_at=?,resolved_by=? WHERE id=? AND resolved_at IS NULL AND ${activeOperator} AND NOT EXISTS(
      SELECT 1 FROM profile_document d WHERE d.profile_id=profile_removal.profile_id)
      AND NOT EXISTS (${pendingContactReports})
      AND (? = 1 OR NOT EXISTS (${casesWithSharedMaterials})) RETURNING id`,
    ).bind(now, actor.userId, id, actor.userId, Number(confirmedEvaluationMaterials)),
    env.DB.prepare(
      "INSERT INTO audit_event SELECT ?,?,'profile.removal.resolved','profile_removal',?,? WHERE changes()=1",
    ).bind(crypto.randomUUID(), actor.userId, id, now),
    env.DB.prepare(
      `INSERT INTO audit_event SELECT ?,?,'profile.removal.evaluation_materials_reviewed','profile_removal',?,?
        WHERE ? = 1 AND changes() = 1 AND EXISTS (
          SELECT 1 FROM profile_removal WHERE id = ? AND EXISTS (${casesWithSharedMaterials})
        )`,
    ).bind(crypto.randomUUID(), actor.userId, id, now, Number(confirmedEvaluationMaterials), id),
    env.DB.prepare(
      "DELETE FROM professional_profile WHERE removal_id=? AND EXISTS(SELECT 1 FROM profile_removal WHERE id=? AND resolved_at IS NOT NULL)",
    ).bind(id, id),
  ]);
  if (!changed.results.length) {
    const row = await env.DB.prepare(`
      SELECT resolved_at, EXISTS (${pendingContactReports}) AS hasPendingContactReport,
        EXISTS (${casesWithSharedMaterials}) AS hasEvaluationMaterials
      FROM profile_removal WHERE id=?
    `).bind(id).first<{ resolved_at: string | null; hasPendingContactReport: number; hasEvaluationMaterials: number }>();
    if (!row) throw missing();
    if (!row.resolved_at) {
      if (row.hasPendingContactReport)
        throw new ProfileError(409, "contact_report_pending", "Resuelve el reporte de contacto pendiente antes de confirmar la eliminación.");
      if (row.hasEvaluationMaterials && !confirmedEvaluationMaterials)
        throw new ProfileError(409, "evaluation_materials_pending", "Revisa las evaluaciones con materiales compartidos antes de confirmar la eliminación.");
      throw new ProfileError(409, "cleanup_pending", "Aún quedan documentos por limpiar.");
    }
  }
}
