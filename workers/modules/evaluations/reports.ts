import { z } from "zod";
import { isOperator, type Actor } from "../../auth/actor.ts";
import { prepareMail } from "../../operations/mail.ts";
import { casePermission } from "./access.ts";
import { readCaseCriteria } from "./cases.ts";
import { commitCaseCommand } from "./commands.ts";
import { EvaluationError, invalid, type CaseAccess, type CommandReceipt } from "./model.ts";
import { reportRetentionPredicate } from "./retention.ts";

const text = (max: number) => z.string().trim().min(1).max(max);
const identifier = z.string().trim().regex(/^[\w.-]{1,128}$/);
const criterionFinding = z.discriminatedUnion("status", [
  z.strictObject({
    criterionId: identifier, status: z.literal("supported"),
    rating: z.enum(["meets", "partially_meets", "does_not_meet"]), evidence: text(3000),
  }),
  z.strictObject({ criterionId: identifier, status: z.literal("pending"), detail: text(3000) }),
]);

export const reportDraftSchema = z.strictObject({
  findings: z.array(criterionFinding).max(130),
  strengths: z.array(text(1000)).max(30),
  uncertainties: z.array(text(1000)).max(30),
  recommendation: z.enum(["advance", "clarify", "do_not_advance"]),
  reviewableFacts: z.array(z.strictObject({ factId: identifier, text: text(2000) })).max(50),
});

export type ReportDraft = z.infer<typeof reportDraftSchema>;
export type CriterionFinding = ReportDraft["findings"][number];
type ReportFact = ReportDraft["reviewableFacts"][number];
type ReportAmendment = { text: string; recordedAt: string };
export type PublishedReport = Omit<ReportDraft, "reviewableFacts"> & {
  publishedAt: string;
  revision: number;
  amendments?: ReportAmendment[];
};
export type EvaluatorReportView = { draft: ReportDraft | null; internalNotes: string | null; published: PublishedReport | null };

export const outcomeSchema = z.enum(["next_round", "offer", "hired"]);
type Outcome = z.infer<typeof outcomeSchema>;
type OutcomeView = { outcome: Outcome; recordedAt: string };

const deletionScope = z.enum(["materials", "case"]);

export const privacyInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("correction"), factId: identifier, reason: text(2000) }),
  z.strictObject({ kind: z.literal("deletion"), scope: deletionScope.default("materials"), reason: text(2000) }),
]);
export const privacyResolutionSchema = z.strictObject({
  resolution: z.enum(["accepted", "denied"]), resolutionNote: text(2000),
  correctedText: text(2000).optional(), reportAmendment: text(3000).optional(),
});
export type PrivacyRequestInput = z.input<typeof privacyInputSchema>;
export type PrivacyResolution = z.infer<typeof privacyResolutionSchema>;
export type PrivacyRequestView = {
  id: string;
  kind: "correction" | "deletion";
  scope: z.infer<typeof deletionScope> | null;
  factId: string | null;
  reason: string | null;
  status: "pending" | "accepted" | "denied";
  requestedAt: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
};

type ReportRow = { body: string; published_at: string; revision: number; amendments_json: string };
const publishedColumns = `
  evaluation_report.body, evaluation_report.published_at, evaluation_report.revision,
  (
    SELECT json_group_array(json_object('text', company_amendment, 'recordedAt', rectified_at) ORDER BY revision)
    FROM evaluation_report_rectification amendment
    WHERE amendment.case_id = evaluation_report.case_id AND amendment.company_amendment IS NOT NULL
  ) AS amendments_json
`;
const unfinished = "evaluation_case.case_status = 'open' AND evaluation_case.participation = 'accepted'";
const ready = `${unfinished} AND EXISTS (
  SELECT 1 FROM evaluation_interview WHERE case_id = evaluation_case.id AND status = 'completed'
)`;
const publishedAndLive = "evaluation_case.case_status = 'delivered' AND " + reportRetentionPredicate;

function forbidden(): never {
  throw new EvaluationError(403, "forbidden", "Esta acción no está disponible para tu cuenta.");
}

function normalize<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

function validateDraft(access: CaseAccess, input: unknown, strict: boolean): ReportDraft {
  const draft = normalize(reportDraftSchema, input);
  const criteria = new Set(readCaseCriteria(access.case).map(({ id }) => id));
  const covered = new Set(draft.findings.map(({ criterionId }) => criterionId));
  if (covered.size !== draft.findings.length || [...covered].some((id) => !criteria.has(id)) ||
      (strict && covered.size !== criteria.size)) {
    throw invalid("Incluye un hallazgo por cada criterio de la vacante.");
  }
  if (new Set(draft.reviewableFacts.map(({ factId }) => factId)).size !== draft.reviewableFacts.length) {
    throw invalid("El identificador de cada hecho debe ser único.");
  }
  return draft;
}

function privateNotesStatement(db: D1Database, caseId: string, notes: string, at: string): D1PreparedStatement {
  return db.prepare(`
    INSERT INTO evaluation_report_notes (case_id, body, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (case_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
  `).bind(caseId, notes, at);
}

function projectReport(row: ReportRow): PublishedReport {
  const { findings, strengths, uncertainties, recommendation } = JSON.parse(row.body) as PublishedReport;
  const amendments = JSON.parse(row.amendments_json) as ReportAmendment[];
  return {
    findings, strengths, uncertainties, recommendation, publishedAt: row.published_at, revision: row.revision,
    ...(amendments.length ? { amendments } : {}),
  };
}

export async function saveReportDraft(
  env: Env, access: CaseAccess, input: unknown, internalNotes: string | undefined, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") forbidden();
  const draft = validateDraft(access, input, false);
  const notes = internalNotes === undefined ? null : normalize(z.string().trim().max(8000), internalNotes);
  return commitCaseCommand(env, {
    access, key, input: { draft, notes }, action: "evaluation.report.draft_saved", expectedVersion,
    where: { sql: ready },
    statements: ({ at }) => {
      const caseId = access.case.id;
      const statements = [env.DB.prepare(`
        INSERT INTO evaluation_report_draft (case_id, body, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (case_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
      `).bind(caseId, JSON.stringify(draft), at)];
      if (notes !== null) {
        statements.push(privateNotesStatement(env.DB, caseId, notes, at));
      }
      return statements;
    },
  });
}

async function publicationNotices(env: Env, access: Extract<CaseAccess, { audience: "evaluator" }>) {
  const row = access.case;
  const recipients = await env.DB.prepare(`
    SELECT
      (SELECT u.email FROM organization_member m JOIN organization o ON o.id = m.org_id
        JOIN "user" u ON u.id = m.user_id WHERE o.id = c.org_id AND o.status = 'verified'
        AND m.role = 'owner' AND u.status = 'active' AND u."emailVerified" = 1) AS company,
      CASE WHEN c.candidate_user_id IS NULL THEN c.candidate_contact_email ELSE
        (SELECT u.email FROM "user" u WHERE u.id = c.candidate_user_id
          AND u.status = 'active' AND u."emailVerified" = 1)
      END AS candidate,
      c.candidate_user_id
    FROM evaluation_case c WHERE c.id = ?
  `).bind(row.id).first<{ company: string | null; candidate: string | null; candidate_user_id: string | null }>();
  if (!recipients) return [];
  const candidatePath = recipients.candidate_user_id ? "/evaluaciones/" : "/evaluaciones/invitacion/";
  const targets = [
    { audience: "company", to: recipients.company, path: `/empresas/${row.org_id}/evaluaciones/${row.id}` },
    { audience: "candidate", to: recipients.candidate, path: candidatePath + row.id },
  ];
  return Promise.all(targets.flatMap(({ audience, to, path }) => to ? [prepareMail(env, {
    eventKey: `evaluation-report:${row.id}:${audience}`, to, template: "evaluation-update",
    data: { url: new URL(path, env.APP_ORIGIN).href },
  })] : []));
}

function publicationStatements(
  db: D1Database, caseId: string, actorId: string, at: string, supplied: ReportDraft | null,
): D1PreparedStatement[] {
  if (!supplied) {
    return [
      db.prepare(`
        INSERT INTO evaluation_report (case_id, body, published_by, published_at)
        SELECT case_id, json_remove(body, '$.reviewableFacts'), ?, ?
        FROM evaluation_report_draft WHERE case_id = ?
      `).bind(actorId, at, caseId),
      db.prepare(`
        INSERT INTO evaluation_report_fact (case_id, fact_id, position, body)
        SELECT d.case_id, fact.value ->> '$.factId', fact.key, fact.value ->> '$.text'
        FROM evaluation_report_draft d, json_each(d.body, '$.reviewableFacts') fact WHERE d.case_id = ?
      `).bind(caseId),
    ];
  }
  const { reviewableFacts, ...report } = supplied;
  return [
    db.prepare("INSERT INTO evaluation_report (case_id, body, published_by, published_at) VALUES (?, ?, ?, ?)")
      .bind(caseId, JSON.stringify(report), actorId, at),
    db.prepare(`
      INSERT INTO evaluation_report_fact (case_id, fact_id, position, body)
      SELECT ?, value ->> '$.factId', key, value ->> '$.text' FROM json_each(?)
    `).bind(caseId, JSON.stringify(reviewableFacts)),
  ];
}

export async function publishReport(
  env: Env, access: CaseAccess, input: unknown, expectedVersion: number, key: string, internalNotes?: string,
): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") forbidden();
  const notes = internalNotes === undefined ? null : normalize(z.string().trim().max(8000), internalNotes);
  const supplied = input === undefined ? null : validateDraft(access, input, true);
  const caseId = access.case.id;
  if (!supplied) {
    const permission = casePermission(access);
    const existing = await env.DB.prepare(`
      SELECT d.body FROM evaluation_report_draft d JOIN evaluation_case ON evaluation_case.id = d.case_id
      WHERE d.case_id = ? AND (${permission.sql})
    `).bind(caseId, ...(permission.bindings ?? [])).first<string>("body");
    if (existing) validateDraft(access, JSON.parse(existing), true);
  }

  const completeDraft = `EXISTS (
    SELECT 1 FROM evaluation_report_draft d WHERE d.case_id = evaluation_case.id
      AND json_array_length(d.body, '$.findings') = json_array_length(evaluation_case.criteria)
  )`;
  return commitCaseCommand(env, {
    access, key, input: { draft: supplied, notes }, action: "evaluation.report.published", expectedVersion,
    changes: { case_status: "delivered" },
    where: { sql: supplied ? ready : ready + " AND " + completeDraft },
    statements: async ({ at }) => [
      ...publicationStatements(env.DB, caseId, access.actor.userId, at, supplied),
      ...(notes === null ? [] : [privateNotesStatement(env.DB, caseId, notes, at)]),
      env.DB.prepare("DELETE FROM evaluation_report_draft WHERE case_id = ?").bind(caseId),
      ...await publicationNotices(env, access),
    ],
  });
}

function publishedScope(access: Exclude<CaseAccess, { audience: "candidate" }>) {
  const permission = casePermission(access);
  return {
    sql: `
      FROM evaluation_report JOIN evaluation_case ON evaluation_case.id = evaluation_report.case_id
      WHERE evaluation_case.id = ? AND ${publishedAndLive} AND (${permission.sql})
    `,
    bindings: [access.case.id, ...(permission.bindings ?? [])],
  };
}

function reportReadAudit(db: D1Database, access: Exclude<CaseAccess, { audience: "candidate" }>) {
  const scope = publishedScope(access);
  return db.prepare(
    "INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at) " +
    "SELECT ?, ?, 'evaluation.report.read', 'evaluation_case', evaluation_case.id, ?" + scope.sql,
  ).bind(crypto.randomUUID(), access.actor.userId, new Date().toISOString(), ...scope.bindings);
}

export async function readEvaluatorReport(env: Env, access: CaseAccess): Promise<EvaluatorReportView | null> {
  if (access.audience !== "evaluator") return null;
  const permission = casePermission(access);
  const [report] = await env.DB.batch<{
    body: string | null; published_at: string | null; revision: number | null;
    amendments_json: string; draft: string | null; notes: string | null;
  }>([
    env.DB.prepare(`
      SELECT ${publishedColumns}, d.body AS draft, n.body AS notes
      FROM evaluation_case
      LEFT JOIN evaluation_report ON evaluation_report.case_id = evaluation_case.id AND ${publishedAndLive}
      LEFT JOIN evaluation_report_draft d ON d.case_id = evaluation_case.id
        AND evaluation_case.case_status = 'open' AND evaluation_case.participation = 'accepted'
      LEFT JOIN evaluation_report_notes n ON n.case_id = evaluation_case.id
        AND (evaluation_report.case_id IS NOT NULL OR d.case_id IS NOT NULL)
      WHERE evaluation_case.id = ? AND (${permission.sql})
    `).bind(access.case.id, ...(permission.bindings ?? [])),
    reportReadAudit(env.DB, access),
  ]);
  const row = report.results[0];
  if (!row) return null;
  return {
    draft: row.draft ? JSON.parse(row.draft) as ReportDraft : null,
    internalNotes: row.notes,
    published: row.body && row.published_at && row.revision
      ? projectReport({
          body: row.body, published_at: row.published_at, revision: row.revision, amendments_json: row.amendments_json,
        })
      : null,
  };
}

export async function readPublishedReport(env: Env, access: CaseAccess): Promise<PublishedReport | null> {
  if (access.audience !== "company") return null;
  const scope = publishedScope(access);
  const [report] = await env.DB.batch<ReportRow>([
    env.DB.prepare("SELECT " + publishedColumns + scope.sql).bind(...scope.bindings),
    reportReadAudit(env.DB, access),
  ]);
  return report.results[0] ? projectReport(report.results[0]) : null;
}

export async function readCandidateFacts(env: Env, access: CaseAccess): Promise<ReportFact[]> {
  if (access.audience !== "candidate") return [];
  const permission = casePermission(access);
  const result = await env.DB.prepare(`
    SELECT f.fact_id AS factId, f.body AS text
    FROM evaluation_report_fact f JOIN evaluation_report ON evaluation_report.case_id = f.case_id
    JOIN evaluation_case ON evaluation_case.id = f.case_id
    WHERE evaluation_case.id = ? AND ${publishedAndLive} AND (${permission.sql})
    ORDER BY f.position, f.fact_id
  `).bind(access.case.id, ...(permission.bindings ?? [])).all<ReportFact>();
  return result.results;
}

export async function readEvaluationOutcomes(env: Env, access: CaseAccess): Promise<OutcomeView[]> {
  if (access.audience === "candidate") return [];
  const permission = casePermission(access);
  const result = await env.DB.prepare(`
    SELECT o.outcome, o.recorded_at AS recordedAt FROM evaluation_outcome o
    JOIN evaluation_case ON evaluation_case.id = o.case_id
    WHERE evaluation_case.id = ? AND (${permission.sql}) ORDER BY o.recorded_at, o.outcome
  `).bind(access.case.id, ...(permission.bindings ?? [])).all<OutcomeView>();
  return result.results;
}

export async function addEvaluationOutcome(
  env: Env, access: CaseAccess, input: unknown, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "company") forbidden();
  const outcome = normalize(outcomeSchema, input);
  return commitCaseCommand(env, {
    access, key, input: outcome, action: "evaluation.outcome." + outcome, expectedVersion,
    where: {
      sql: `evaluation_case.case_status = 'delivered' AND NOT EXISTS (
        SELECT 1 FROM evaluation_outcome WHERE case_id = evaluation_case.id AND outcome = ?
      )`, bindings: [outcome],
    },
    statements: ({ at }) => [env.DB.prepare(`
      INSERT INTO evaluation_outcome (case_id, outcome, recorded_by, recorded_at) VALUES (?, ?, ?, ?)
    `).bind(access.case.id, outcome, access.actor.userId, at)],
  });
}

export async function listPrivacyRequests(env: Env, access: CaseAccess): Promise<PrivacyRequestView[]> {
  if (access.audience === "company") return [];
  const permission = casePermission(access);
  const result = await env.DB.prepare(`
    SELECT p.id, p.kind, p.scope, p.fact_id AS factId, p.reason, p.status, p.requested_at AS requestedAt,
      p.resolution_note AS resolutionNote, p.resolved_at AS resolvedAt
    FROM evaluation_privacy_request p JOIN evaluation_case ON evaluation_case.id = p.case_id
    WHERE evaluation_case.id = ? AND (${permission.sql}) ORDER BY p.requested_at DESC, p.id
  `).bind(access.case.id, ...(permission.bindings ?? [])).all<PrivacyRequestView>();
  return result.results;
}

export async function createPrivacyRequest(
  env: Env, access: CaseAccess, input: unknown, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "candidate") forbidden();
  const request = normalize(privacyInputSchema, input);
  const factId = request.kind === "correction" ? request.factId : null;
  const scope = request.kind === "deletion" ? request.scope : null;
  const inputForReceipt = scope === "materials" ? { kind: request.kind, reason: request.reason } : request;
  const factGuard = request.kind === "correction" ? `EXISTS (
    SELECT 1 FROM evaluation_report_fact f JOIN evaluation_report ON evaluation_report.case_id = f.case_id
    WHERE f.case_id = evaluation_case.id AND f.fact_id = ? AND ${publishedAndLive}
  )` : "1";
  return commitCaseCommand(env, {
    access, key, input: inputForReceipt, action: "evaluation.privacy.requested." + request.kind, expectedVersion,
    where: {
      sql: `${factGuard} AND NOT EXISTS (
        SELECT 1 FROM evaluation_privacy_request
        WHERE case_id = evaluation_case.id AND kind = ? AND (
          (fact_id IS ? AND scope IS ? AND status = 'pending') OR (scope = 'case' AND status = 'accepted')
        )
      )`,
      bindings: [...(factId ? [factId] : []), request.kind, factId, scope],
    },
    statements: ({ commandId, at }) => [env.DB.prepare(`
      INSERT INTO evaluation_privacy_request (id, case_id, kind, scope, fact_id, reason, requested_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(commandId, access.case.id, request.kind, scope, factId, request.reason, at)],
  });
}

function removeCaseMaterials(db: D1Database, caseId: string, requestId: string, at: string): D1PreparedStatement[] {
  return [
    db.prepare(`
      INSERT INTO evaluation_material_deletion (object_key, request_id, available_at)
      SELECT object_key, ?, CASE
        WHEN state IN ('reserved', 'abandoned') AND reservation_expires_at > ? THEN reservation_expires_at
        ELSE ? END
      FROM evaluation_material WHERE case_id = ? AND object_key IS NOT NULL
    `).bind(requestId, at, at, caseId),
    db.prepare("DELETE FROM evaluation_material WHERE case_id = ?").bind(caseId),
  ];
}

function redactCandidateData(db: D1Database, caseId: string, at: string, actorId: string): D1PreparedStatement[] {
  return [
    db.prepare(`
      UPDATE evaluation_case SET participation = 'withdrawn'
      WHERE id = ? AND case_status = 'open' AND participation IN ('accepted','invited')
    `).bind(caseId),
    db.prepare(`
      INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
      SELECT ?, ?, 'evaluation.participation.withdrawn', 'evaluation_case', ?, ? WHERE changes() > 0
    `).bind(crypto.randomUUID(), actorId, caseId, at),
    db.prepare(`
      UPDATE evaluation_case SET candidate_user_id = NULL, candidate_profile_id = NULL, candidate_contact_email = NULL,
        candidate_name = NULL, candidate_reference_url = NULL, invitation_purged_at = ?
      WHERE id = ?
    `).bind(at, caseId),
    db.prepare("DELETE FROM evaluation_invitation_tokens WHERE case_id = ?").bind(caseId),
    db.prepare("DELETE FROM evaluation_candidate_sessions WHERE case_id = ?").bind(caseId),
    db.prepare("DELETE FROM evaluation_report WHERE case_id = ?").bind(caseId),
    db.prepare("DELETE FROM evaluation_report_draft WHERE case_id = ?").bind(caseId),
    db.prepare("DELETE FROM evaluation_report_notes WHERE case_id = ?").bind(caseId),
    db.prepare("UPDATE evaluation_interview SET meeting_url = NULL WHERE case_id = ?").bind(caseId),
    db.prepare("UPDATE evaluation_privacy_request SET reason = NULL, resolution_note = NULL WHERE case_id = ?").bind(caseId),
  ];
}

export async function resolvePrivacyRequest(
  env: Env, access: CaseAccess, requestId: string, input: unknown, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") forbidden();
  const decision = normalize(privacyResolutionSchema, input);
  const caseId = access.case.id;
  const permission = casePermission(access);
  const request = await env.DB.prepare(`
    SELECT p.kind, p.scope, p.fact_id FROM evaluation_privacy_request p JOIN evaluation_case ON evaluation_case.id = p.case_id
    WHERE evaluation_case.id = ? AND p.id = ? AND (${permission.sql})
  `).bind(caseId, requestId, ...(permission.bindings ?? [])).first<{
    kind: PrivacyRequestView["kind"]; scope: PrivacyRequestView["scope"]; fact_id: string | null;
  }>();
  if (!request) throw new EvaluationError(404, "not_found", "No encontramos esta solicitud.");
  const correction = decision.resolution === "accepted" && request.kind === "correction";
  const deletion = decision.resolution === "accepted" && request.kind === "deletion";
  if (correction !== (decision.correctedText !== undefined)) {
    throw invalid("Incluye el texto corregido solo al aceptar una rectificación.");
  }
  if (decision.reportAmendment !== undefined && !correction) {
    throw invalid("Solo puedes añadir una rectificación al informe al aceptar una corrección.");
  }
  const pending = `EXISTS (
    SELECT 1 FROM evaluation_privacy_request WHERE id = ? AND case_id = evaluation_case.id AND status = 'pending'
  )`;
  const rectifiable = `EXISTS (
    SELECT 1 FROM evaluation_report_fact f JOIN evaluation_report ON evaluation_report.case_id = f.case_id
    WHERE f.case_id = evaluation_case.id AND f.fact_id = ? AND ${publishedAndLive}
  )`;
  return commitCaseCommand(env, {
    access, key, input: { requestId, ...decision }, action: "evaluation.privacy." + decision.resolution, expectedVersion,
    where: {
      sql: correction ? pending + " AND " + rectifiable : pending,
      bindings: correction ? [requestId, request.fact_id] : [requestId],
    },
    statements: ({ at }) => {
      const db = env.DB;
      const result = [db.prepare(`
        UPDATE evaluation_privacy_request SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ?
        WHERE id = ? AND case_id = ?
      `).bind(decision.resolution, decision.resolutionNote, access.actor.userId, at, requestId, caseId)];
      if (correction) {
        result.push(
          db.prepare(`
            INSERT INTO evaluation_report_rectification
              (request_id, case_id, revision, previous_text, corrected_text, rectified_at, company_amendment)
            SELECT ?, evaluation_report.case_id, evaluation_report.revision + 1, f.body, ?, ?, ?
            FROM evaluation_report JOIN evaluation_report_fact f ON evaluation_report.case_id = f.case_id
            WHERE evaluation_report.case_id = ? AND f.fact_id = ?
          `).bind(requestId, decision.correctedText, at, decision.reportAmendment ?? null, caseId, request.fact_id),
          db.prepare(`UPDATE evaluation_report_fact SET body = ? WHERE case_id = ? AND fact_id = ?`)
            .bind(decision.correctedText, caseId, request.fact_id),
          db.prepare(`UPDATE evaluation_report SET revision = revision + 1 WHERE case_id = ?`).bind(caseId),
        );
      }
      if (deletion) result.push(...removeCaseMaterials(db, caseId, requestId, at));
      if (deletion && request.scope === "case") result.push(...redactCandidateData(db, caseId, at, access.actor.userId));
      return result;
    },
  });
}

export type EvaluationMetrics = {
  profileRequests: number;
  externalRequests: number;
  accepted: number;
  paid: number;
  averageHoursToInterview: number | null;
  delivered: number;
  deliveredOnTime: number;
  nextRound: number;
  offers: number;
  hired: number;
};

export async function readEvaluationMetrics(env: Env, actor: Actor): Promise<EvaluationMetrics> {
  if (!await isOperator(env, actor)) forbidden();
  const result = await env.DB.prepare(`
    WITH published AS (
      SELECT entity_id AS case_id, MIN(at) AS at FROM audit_event
      WHERE entity_type = 'evaluation_case' AND action = 'evaluation.report.published' GROUP BY entity_id
    ), interviewed AS (
      SELECT case_id, MIN(completed_at) AS at FROM evaluation_interview WHERE status = 'completed' GROUP BY case_id
    )
    SELECT
      COUNT(CASE WHEN c.candidate_origin = 'profile' THEN 1 END) AS profileRequests,
      COUNT(CASE WHEN c.candidate_origin = 'external' THEN 1 END) AS externalRequests,
      COUNT(CASE WHEN d.response = 'accept' THEN 1 END) AS accepted,
      COUNT(p.paid_at) AS paid,
      ROUND(AVG((julianday(i.at) - julianday(c.created_at)) * 24), 2) AS averageHoursToInterview,
      COUNT(pub.at) AS delivered,
      COUNT(CASE WHEN date(pub.at) <= offer.delivery_target THEN 1 END) AS deliveredOnTime,
      (SELECT count(*) FROM evaluation_outcome WHERE outcome = 'next_round') AS nextRound,
      (SELECT count(*) FROM evaluation_outcome WHERE outcome = 'offer') AS offers,
      (SELECT count(*) FROM evaluation_outcome WHERE outcome = 'hired') AS hired
    FROM evaluation_case c
    LEFT JOIN evaluation_candidate_decision d ON d.case_id = c.id
    LEFT JOIN evaluation_payment p ON p.case_id = c.id
    LEFT JOIN evaluation_offer offer ON offer.case_id = c.id AND offer.version = p.offer_version
    LEFT JOIN interviewed i ON i.case_id = c.id
    LEFT JOIN published pub ON pub.case_id = c.id
  `).first<EvaluationMetrics>();
  if (!result) throw new Error("Missing evaluation metrics");
  return result;
}
