const day = 24 * 60 * 60 * 1000;
const batchLimit = 40;
const closingActions = "('evaluation.billing.cancel', 'evaluation.participation.withdrawn', 'evaluation.report.published')";

const closedBy = (cutoff: string) => `EXISTS (
  SELECT 1 FROM audit_event retention_close
  WHERE retention_close.entity_type = 'evaluation_case' AND retention_close.entity_id = evaluation_case.id
    AND retention_close.action IN ${closingActions} AND retention_close.at <= ${cutoff}
)`;

export const materialRetentionPredicate = `NOT ${closedBy("strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')")}`;
export const reportRetentionPredicate = "evaluation_report.published_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-180 days')";

const expiredInvitation = `invitation_purged_at IS NULL AND participation IN ('invited', 'expired')
  AND invitation_expires_at <= ?`;

const expiredMaterial = `(evaluation_material.reservation_expires_at IS NULL OR evaluation_material.reservation_expires_at <= ?)
  AND (evaluation_material.state IN ('reserved', 'abandoned') OR (? = 1 AND ${closedBy("?")}))`;

const expiredReport = `${closedBy("?")} AND (
  EXISTS (SELECT 1 FROM evaluation_report WHERE case_id = evaluation_case.id) OR
  EXISTS (SELECT 1 FROM evaluation_report_draft WHERE case_id = evaluation_case.id) OR
  EXISTS (SELECT 1 FROM evaluation_report_notes WHERE case_id = evaluation_case.id)
)`;

type Count = { invitations: number; materials: number; reports: number };
type DeletionCount = { eligible: number; purged: number; failed: number };

export type RetentionSummary = {
  enabled: boolean;
  eligible: Count;
  purged: Count;
  failed: number;
  approvedDeletions: DeletionCount;
};

function zero(): Count {
  return { invitations: 0, materials: 0, reports: 0 };
}

async function purgeInvitation(db: D1Database, id: string, cutoff: string, at: string): Promise<number> {
  const [updated] = await db.batch([
    db.prepare(`
      UPDATE evaluation_case
      SET participation = 'expired', invitation_purged_at = ?,
        candidate_contact_email = NULL, candidate_name = NULL, candidate_reference_url = NULL,
        candidate_profile_id = NULL
      WHERE id = ? AND ${expiredInvitation}
    `).bind(at, id, cutoff),
    db.prepare("DELETE FROM evaluation_invitation_tokens WHERE case_id = ? AND changes() > 0").bind(id),
    db.prepare(`
      DELETE FROM evaluation_candidate_sessions
      WHERE case_id = ? AND EXISTS (SELECT 1 FROM evaluation_case WHERE id = ? AND invitation_purged_at IS NOT NULL)
    `).bind(id, id),
  ]);
  return updated.meta.changes;
}

async function purgeReport(db: D1Database, id: string, cutoff: string): Promise<boolean> {
  const [report, draft, notes] = await db.batch([
    db.prepare(`
      DELETE FROM evaluation_report WHERE case_id IN (SELECT id FROM evaluation_case WHERE id = ? AND ${closedBy("?")})
    `).bind(id, cutoff),
    db.prepare(`
      DELETE FROM evaluation_report_draft WHERE case_id IN (SELECT id FROM evaluation_case WHERE id = ? AND ${closedBy("?")})
    `).bind(id, cutoff),
    db.prepare(`
      DELETE FROM evaluation_report_notes WHERE case_id IN (SELECT id FROM evaluation_case WHERE id = ? AND ${closedBy("?")})
    `).bind(id, cutoff),
    db.prepare(`
      UPDATE evaluation_privacy_request SET reason = NULL, resolution_note = NULL
      WHERE case_id IN (SELECT id FROM evaluation_case WHERE id = ? AND ${closedBy("?")})
        AND status <> 'pending'
    `).bind(id, cutoff),
  ]);
  return report.meta.changes + draft.meta.changes + notes.meta.changes > 0;
}

async function purgeMaterial(env: Env, id: string, at: string, cutoff: string, includeAvailable: boolean): Promise<number> {
  const row = await env.DB.prepare(`
    UPDATE evaluation_material SET state = 'abandoned', file_name = NULL, reference_url = NULL, body_text = NULL,
      source_cv_id = NULL, source_cv_version = NULL
    WHERE id = ? AND case_id IN (SELECT evaluation_case.id FROM evaluation_case WHERE ${expiredMaterial})
    RETURNING object_key
  `).bind(id, at, Number(includeAvailable), cutoff).first<{ object_key: string | null }>();
  if (!row) return 0;
  if (row.object_key) await env.DOCUMENTS.delete(row.object_key);
  const removed = await env.DB.prepare(`
    DELETE FROM evaluation_material WHERE id = ? AND state = 'abandoned' AND object_key IS ?
  `).bind(id, row.object_key).run();
  return removed.meta.changes;
}

async function purgeApprovedDeletions(env: Env, now: string): Promise<DeletionCount> {
  const { results } = await env.DB.prepare(`
    SELECT object_key FROM evaluation_material_deletion WHERE available_at <= ?
    ORDER BY available_at, object_key LIMIT ?
  `).bind(now, batchLimit).all<{ object_key: string }>();
  const counts: DeletionCount = { eligible: results.length, purged: 0, failed: 0 };
  for (const { object_key } of results) {
    try {
      await env.DOCUMENTS.delete(object_key);
      const removed = await env.DB.prepare("DELETE FROM evaluation_material_deletion WHERE object_key = ?")
        .bind(object_key).run();
      counts.purged += removed.meta.changes;
    } catch {
      counts.failed++;
    }
  }
  return counts;
}

export async function applyRetention(env: Env, at: Date, enabled: boolean): Promise<RetentionSummary> {
  const now = at.toISOString();
  const approvedDeletions = await purgeApprovedDeletions(env, now);
  const cutoff = (days: number) => new Date(at.getTime() - days * day).toISOString();
  const inviteCutoff = cutoff(30);
  const materialCutoff = cutoff(90);
  const reportCutoff = cutoff(180);
  const db = env.DB;
  const eligibleMaterials = (includeAvailable: boolean) => db.prepare(`
    SELECT evaluation_material.id FROM evaluation_material
    JOIN evaluation_case ON evaluation_case.id = evaluation_material.case_id
    WHERE ${expiredMaterial} ORDER BY evaluation_material.created_at, evaluation_material.id LIMIT ?
  `).bind(now, Number(includeAvailable), materialCutoff, batchLimit);
  const [invites, materials, reports] = await db.batch<{ id: string }>([
    db.prepare(`SELECT id FROM evaluation_case WHERE ${expiredInvitation} ORDER BY invitation_expires_at, id LIMIT ?`)
      .bind(inviteCutoff, batchLimit),
    eligibleMaterials(true),
    db.prepare(`SELECT id FROM evaluation_case WHERE ${expiredReport} ORDER BY updated_at, id LIMIT ?`)
      .bind(reportCutoff, batchLimit),
  ]);
  const eligible = { invitations: invites.results.length, materials: materials.results.length, reports: reports.results.length };
  const summary: RetentionSummary = { enabled, eligible, purged: zero(), failed: 0, approvedDeletions };
  // Release expired upload reservations even while retention of shared material is disabled.
  const materialCleanup = enabled ? materials : await eligibleMaterials(false).all<{ id: string }>();
  for (const { id } of materialCleanup.results) {
    try {
      summary.purged.materials += await purgeMaterial(env, id, now, materialCutoff, enabled);
    } catch {
      summary.failed++;
    }
  }
  if (!enabled) return summary;
  for (const { id } of invites.results) {
    summary.purged.invitations += await purgeInvitation(db, id, inviteCutoff, now);
  }
  for (const { id } of reports.results) {
    if (await purgeReport(db, id, reportCutoff)) summary.purged.reports++;
  }
  return summary;
}
