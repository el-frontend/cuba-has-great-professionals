import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import auth from "../../migrations/0001_auth.sql?raw";
import platform from "../../migrations/0002_platform.sql?raw";
import operations from "../../migrations/0003_operations.sql?raw";
import directory from "../../migrations/0010_directory.sql?raw";
import directoryContributions from "../../migrations/0011_directory_contributions.sql?raw";
import profiles from "../../migrations/0020_profiles.sql?raw";
import profileDocuments from "../../migrations/0021_profile_documents.sql?raw";
import profilePrivacy from "../../migrations/0022_profile_privacy.sql?raw";
import portfolios from "../../migrations/0023_public_portfolios.sql?raw";
import portfolioReviews from "../../migrations/0046_portfolio_review.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import savedProfiles from "../../migrations/0032_saved_profiles.sql?raw";
import contact from "../../migrations/0033_contact.sql?raw";
import evaluationCases from "../../migrations/0040_evaluation_cases.sql?raw";
import evaluationInvitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import evaluationBilling from "../../migrations/0042_evaluation_billing.sql?raw";
import evaluationInterviews from "../../migrations/0043_evaluation_interviews.sql?raw";
import evaluationReports from "../../migrations/0044_evaluation_reports.sql?raw";
import evaluationDeletionScope from "../../migrations/0045_evaluation_deletion_scope.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import materialQuota from "../../migrations/0050_evaluation_material_quota.sql?raw";
import privacyUnlink from "../../migrations/0051_evaluation_privacy_unlink.sql?raw";
import { account } from "../profiles/fixture";
import { createCase, claimCase, readCaseCriteria } from "../../workers/modules/evaluations/cases";
import { listCandidateInvitations } from "../../workers/modules/evaluations/candidates";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations";
import { createVacancy } from "../../workers/modules/companies/vacancies";
import type { CaseRow } from "../../workers/modules/evaluations/model";
import {
  addEvaluationOutcome, createPrivacyRequest, listPrivacyRequests, publishReport, readCandidateFacts,
  readEvaluatorReport, readPublishedReport, resolvePrivacyRequest, saveReportDraft, type ReportDraft,
} from "../../workers/modules/evaluations/reports";
import { applyRetention } from "../../workers/modules/evaluations/retention";
import { readPublicActivity } from "../../workers/modules/profiles/public-portfolios";

beforeAll(async () => {
  const migrations = [
    auth, platform, operations, directory, directoryContributions, profiles, profileDocuments, profilePrivacy, portfolios, portfolioReviews,
    companies, vacancies, savedProfiles, contact,
    evaluationCases, evaluationInvitations, evaluationBilling, evaluationInterviews, evaluationReports, evaluationDeletionScope,
    invitationUsage, materialQuota, privacyUnlink,
  ];
  for (const migration of migrations) {
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement.trim())));
  }
});

const key = () => crypto.randomUUID();

async function fixture(completed = true) {
  const [owner, operator, candidate] = await Promise.all([account(), account(true), account()]);
  const pending = await createOrganization(env, owner, {
    name: "Empresa", domain: owner.email.replace("@", "."), countryCode: "CA",
    contactEmail: owner.email, modalities: [],
  });
  const org = await reviewOrganization(env, operator, pending.id, {
    status: "verified", reason: "Confirmada", revision: pending.revision,
  });
  const vacancy = await createVacancy(env, owner, org.id, {
    title: "Ingeniera de datos", status: "active", level: "senior", responsibilities: "Analizar datos",
    required: ["SQL"], preferred: [], language: "es", overlapHours: 4,
    budgetMinMinor: 2000, budgetMaxMinor: 4000, currency: "USD", modality: "remote_cuba",
  });
  const { caseId, version } = await createCase(env, owner, org.id, {
    vacancyId: vacancy.id, questions: ["¿Cómo documentas tu trabajo?"],
    candidate: { origin: "external", email: candidate.email },
  }, key());
  await claimCase(env, operator, caseId, version, key());
  const at = new Date().toISOString();
  await env.DB.prepare(`
    UPDATE evaluation_case SET candidate_user_id = ?, participation = 'accepted' WHERE id = ?
  `).bind(candidate.userId, caseId).run();
  if (completed) {
    await env.DB.prepare(`
      INSERT INTO evaluation_interview
        (id, case_id, case_version, status, starts_at, time_zone, completed_at, created_at, scheduled_by)
      VALUES (?, ?, 2, 'completed', ?, 'UTC', ?, ?, ?)
    `).bind(key(), caseId, at, at, at, operator.userId).run();
  }
  const row = (await env.DB.prepare("SELECT * FROM evaluation_case WHERE id = ?").bind(caseId).first<CaseRow>())!;
  const evaluator = { audience: "evaluator" as const, actor: operator, case: row };
  const company = { audience: "company" as const, actor: owner, case: row, role: "owner" as const };
  const professional = { audience: "candidate" as const, actor: candidate, case: row, sessionHash: null };
  const draft: ReportDraft = {
    findings: readCaseCriteria(row).map(({ id }) => ({
      criterionId: id, status: "pending", detail: "Falta una muestra.",
    })),
    strengths: ["Documentación clara"], uncertainties: ["Evidencia limitada"], recommendation: "clarify",
    reviewableFacts: [{ factId: "sql-experience", text: "Trabajó dos años con SQL." }],
  };
  return { caseId, row, evaluator, company, professional, draft };
}

it("exige exactamente un hallazgo por criterio de la vacante", async () => {
  const { evaluator, draft, row } = await fixture();
  const missing = { ...draft, findings: draft.findings.slice(0, 1) };
  const repeated = { ...draft, findings: [draft.findings[0], draft.findings[0]] };
  for (const input of [missing, repeated]) {
    await expect(publishReport(env, evaluator, input, row.version, key())).rejects.toMatchObject({ status: 400 });
  }
});

it("bloquea la publicación hasta que se completa la entrevista", async () => {
  const { evaluator, draft, row } = await fixture(false);
  await expect(publishReport(env, evaluator, draft, row.version, key())).rejects.toMatchObject({ status: 409 });
});

it("agrega las empresas verificadas, entrevistas completadas y contrataciones registradas", async () => {
  const before = await readPublicActivity(env);
  await fixture(false);
  const { evaluator, company, draft, row } = await fixture();
  const report = await publishReport(env, evaluator, draft, row.version, key());
  await addEvaluationOutcome(env, company, "hired", report.version, key());
  expect(await readPublicActivity(env)).toEqual({
    profiles: before.profiles,
    companies: before.companies + 2,
    interviews: before.interviews + 1,
    hires: before.hires + 1,
  });
});

it("bloquea publicaciones si la persona retira su participación", async () => {
  const { evaluator, draft, row } = await fixture();
  await env.DB.prepare("UPDATE evaluation_case SET participation = 'withdrawn' WHERE id = ?").bind(row.id).run();
  await expect(publishReport(env, evaluator, draft, row.version, key())).rejects.toMatchObject({ status: 409 });
});

it("publica una sola vez y audita las lecturas de la empresa y el evaluador", async () => {
  const { evaluator, company, draft, row, caseId } = await fixture();
  const publicationKey = key();
  const [first, replay] = await Promise.all([
    publishReport(env, evaluator, draft, row.version, publicationKey),
    publishReport(env, evaluator, draft, row.version, publicationKey),
  ]);
  expect(replay).toEqual(first);
  expect(await readPublishedReport(env, company)).toMatchObject({ recommendation: "clarify", revision: 1 });
  expect(await readEvaluatorReport(env, evaluator)).toMatchObject({ published: { revision: 1 } });
  const messages = await env.DB.prepare("SELECT count(*) AS n FROM mail_outbox WHERE instr(event_key, ?) = 1")
    .bind("evaluation-report:" + caseId + ":").first<number>("n");
  expect(messages).toBe(2);
  const events = await env.DB.prepare(`
    SELECT action FROM audit_event WHERE entity_id = ? AND action IN ('evaluation.report.published','evaluation.report.read')
    ORDER BY rowid
  `).bind(caseId).all<{ action: string }>();
  expect(events.results.map(({ action }) => action)).toEqual([
    "evaluation.report.published", "evaluation.report.read", "evaluation.report.read",
  ]);
  const outcome = await addEvaluationOutcome(env, company, "next_round", first.version, key());
  expect(outcome.version).toBe(first.version + 1);
});

it("separa las notas del borrador, el informe para empresa y los hechos revisables", async () => {
  const { evaluator, company, professional, draft, row } = await fixture();
  const saved = await saveReportDraft(env, evaluator, draft, "Comentario interno", row.version, key());
  expect(await readEvaluatorReport(env, evaluator)).toMatchObject({ draft, internalNotes: "Comentario interno", published: null });
  expect(await readPublishedReport(env, company)).toBeNull();
  expect(await readCandidateFacts(env, professional)).toEqual([]);
  const publicationKey = key();
  const publishedReceipts = await Promise.all([
    publishReport(env, evaluator, undefined, saved.version, publicationKey),
    publishReport(env, evaluator, undefined, saved.version, publicationKey),
  ]);
  expect(publishedReceipts[0]).toEqual(publishedReceipts[1]);
  const published = await readPublishedReport(env, company);
  expect(published).toMatchObject({ strengths: ["Documentación clara"] });
  expect(JSON.stringify(published)).not.toContain("Comentario interno");
  expect(JSON.stringify(published)).not.toContain("Trabajó dos años");
  expect(await readCandidateFacts(env, professional)).toEqual(draft.reviewableFacts);
});

it("solo permite a la empresa correspondiente abrir el informe", async () => {
  const { evaluator, company, professional, draft, row } = await fixture();
  await publishReport(env, evaluator, draft, row.version, key());
  const other = await fixture();
  expect(await readPublishedReport(env, { ...company, actor: other.company.actor })).toBeNull();
  expect(await readPublishedReport(env, professional)).toBeNull();
});

it("rectifica un hecho a petición del candidato y deja un historial de la versión entregada", async () => {
  const { evaluator, company, professional, draft, row } = await fixture();
  const delivered = await publishReport(env, evaluator, draft, row.version, key());
  const privacy = await createPrivacyRequest(env, professional, {
    kind: "correction", factId: "sql-experience", reason: "La fecha es incorrecta.",
  }, delivered.version, key());
  const requests = await listPrivacyRequests(env, professional);
  expect(requests).toHaveLength(1);
  await resolvePrivacyRequest(env, evaluator, requests[0].id, {
    resolution: "accepted", resolutionNote: "Fecha confirmada.", correctedText: "Trabajó tres años con SQL.",
    reportAmendment: "La trayectoria con SQL se confirmó después de publicar.",
  }, privacy.version, key());
  expect(await readCandidateFacts(env, professional)).toEqual([{ factId: "sql-experience", text: "Trabajó tres años con SQL." }]);
  const published = await readPublishedReport(env, company);
  expect(published).toMatchObject({
    revision: 2,
    amendments: [{ text: "La trayectoria con SQL se confirmó después de publicar.", recordedAt: expect.any(String) }],
  });
  expect(JSON.stringify(published)).not.toContain("Trabajó tres años");
  expect(JSON.stringify(published)).not.toContain("Fecha confirmada");
});

it("detecta retención sin borrar y conserva el caso mínimo al reintentar la purga", async () => {
  const { evaluator, company, draft, row, caseId } = await fixture();
  await publishReport(env, evaluator, draft, row.version, key());
  const future = new Date(Date.now() + 181 * 86_400_000);
  expect((await applyRetention(env, future, false)).eligible.reports).toBeGreaterThan(0);
  expect(await readPublishedReport(env, company)).toMatchObject({ revision: 1 });
  expect((await applyRetention(env, future, true)).purged.reports).toBeGreaterThan(0);
  expect(await readPublishedReport(env, company)).toBeNull();
  expect(await env.DB.prepare("SELECT case_status FROM evaluation_case WHERE id = ?").bind(caseId).first("case_status")).toBe("delivered");
  expect((await applyRetention(env, future, true)).purged.reports).toBe(0);
});

it("reintenta el borrado R2 y conserva los materiales de casos vigentes", async () => {
  const expired = await fixture();
  const current = await fixture();
  const file = key();
  const currentFile = key();
  const objectKey = "tests/evaluations/" + file;
  const at = new Date().toISOString();
  for (const [id, caseId, path] of [
    [file, expired.caseId, objectKey],
    [currentFile, current.caseId, "tests/evaluations/" + currentFile],
  ]) {
    await env.DB.prepare(`
      INSERT INTO evaluation_material (id, case_id, kind, state, object_key, file_name, consent_version,
        consent_recorded_at, created_at, available_at)
      VALUES (?, ?, 'pdf', 'available', ?, 'Documento.pdf', 'v1', ?, ?, ?)
    `).bind(id, caseId, path, at, at, at).run();
  }

  await publishReport(env, expired.evaluator, expired.draft, expired.row.version, key());
  const future = new Date(Date.now() + 91 * 86_400_000);
  let deletedKey: string | string[] | undefined;
  const unavailable = { ...env, DOCUMENTS: { async delete() { throw new Error("R2 unavailable"); } } as unknown as R2Bucket };
  const recovered = {
    ...env,
    DOCUMENTS: { async delete(path: string | string[]) { deletedKey = path; } } as R2Bucket,
  };
  const dryRun = await applyRetention(unavailable, future, false);
  expect(dryRun.eligible.materials).toBe(1);
  expect(dryRun.purged.materials).toBe(0);
  const failed = await applyRetention(unavailable, future, true);
  expect(failed.failed).toBe(1);
  expect(failed.purged.materials).toBe(0);
  expect(await env.DB.prepare("SELECT state, file_name FROM evaluation_material WHERE id = ?").bind(file).first())
    .toMatchObject({ state: "abandoned", file_name: null });
  const retry = await applyRetention(recovered, future, true);
  expect(retry.purged.materials).toBe(1);
  expect(deletedKey).toBe(objectKey);
  expect(await env.DB.prepare("SELECT state FROM evaluation_material WHERE id = ?").bind(file).first()).toBeNull();
  expect(await env.DB.prepare("SELECT state FROM evaluation_material WHERE id = ?").bind(currentFile).first("state")).toBe("available");
});

it("limpia las reservas de carga vencidas aunque la retención de materiales siga desactivada", async () => {
  const { caseId } = await fixture();
  const id = key();
  const objectKey = `evaluation-materials/${id}`;
  const expires = new Date();
  const at = expires.toISOString();
  await env.DB.prepare(`
    INSERT INTO evaluation_material (id, case_id, kind, state, object_key, file_name, consent_version,
      consent_recorded_at, reservation_expires_at, created_at, attachment_bytes)
    VALUES (?, ?, 'pdf', 'reserved', ?, 'prueba.pdf', 'test', ?, ?, ?, 15)
  `).bind(id, caseId, objectKey, at, at, at).run();
  await env.DOCUMENTS.put(objectKey, "%PDF-1.7 prueba");

  expect((await applyRetention(env, new Date(expires.getTime() - 1), false)).purged.materials).toBe(0);
  expect((await applyRetention(env, expires, false)).purged.materials).toBe(1);
  expect(await env.DOCUMENTS.get(objectKey)).toBeNull();
  expect(await env.DB.prepare("SELECT id FROM evaluation_material WHERE id = ?").bind(id).first()).toBeNull();
});

it("revoca datos y credenciales al aprobar la eliminación de datos del caso", async () => {
  const { evaluator, company, professional, draft, row, caseId } = await fixture();
  const delivered = await publishReport(env, evaluator, draft, row.version, key(), "Análisis interno");
  const request = await createPrivacyRequest(env, professional, {
    kind: "deletion", scope: "case", reason: "Solicito eliminar mis datos.",
  }, delivered.version, key());
  await resolvePrivacyRequest(env, evaluator, request.commandId, {
    resolution: "accepted", resolutionNote: "Eliminación aprobada.",
  }, request.version, key());
  expect(await readCandidateFacts(env, professional)).toEqual([]);
  expect(await readPublishedReport(env, company)).toBeNull();
  expect(await readEvaluatorReport(env, evaluator)).toEqual({ draft: null, internalNotes: null, published: null });
  expect(await listPrivacyRequests(env, professional)).toEqual([]);
  expect(await listCandidateInvitations(env, professional.actor)).toEqual([]);
  expect(await listPrivacyRequests(env, evaluator)).toMatchObject([{ status: "accepted", reason: null, resolutionNote: null }]);
  expect(await env.DB.prepare(`
    SELECT candidate_user_id, candidate_contact_email, candidate_reference_url, case_status FROM evaluation_case WHERE id = ?
  `).bind(caseId).first()).toMatchObject({
    candidate_user_id: null, candidate_contact_email: null, candidate_reference_url: null, case_status: "delivered",
  });
});

it("desvincula eliminaciones completas anteriores y conserva el acceso tras eliminar solo materiales", async () => {
  const complete = await fixture();
  const materials = await fixture();
  for (const [record, scope] of [[complete, "case"], [materials, "materials"]] as const) {
    await env.DB.prepare(`
      INSERT INTO evaluation_privacy_request (id, case_id, kind, status, scope, requested_at, resolved_at)
      VALUES (?, ?, 'deletion', 'accepted', ?, ?, ?)
    `).bind(key(), record.caseId, scope, record.row.created_at, record.row.created_at).run();
  }
  await env.DB.prepare(privacyUnlink).run();
  expect(await listCandidateInvitations(env, complete.professional.actor)).toEqual([]);
  expect(await listCandidateInvitations(env, materials.professional.actor)).toMatchObject([{ id: materials.caseId }]);
});

it("purga solo las invitaciones vencidas sin respuesta y conserva el registro comercial", async () => {
  const expired = await fixture(false);
  const current = await fixture(false);
  const deadline = new Date(Date.now() - 31 * 86_400_000).toISOString();
  await env.DB.prepare("UPDATE evaluation_case SET participation = 'invited', invitation_expires_at = ? WHERE id = ?")
    .bind(deadline, expired.caseId).run();
  await env.DB.prepare("UPDATE evaluation_case SET participation = 'invited' WHERE id = ?").bind(current.caseId).run();
  expect((await applyRetention(env, new Date(), true)).purged.invitations).toBe(1);
  const fields = `
    SELECT candidate_contact_email, case_status, participation FROM evaluation_case WHERE id = ?
  `;
  expect(await env.DB.prepare(fields).bind(expired.caseId).first()).toMatchObject({
    candidate_contact_email: null, case_status: "open", participation: "expired",
  });
  expect(await env.DB.prepare(fields).bind(current.caseId).first()).toMatchObject({
    candidate_contact_email: current.professional.actor.email, case_status: "open", participation: "invited",
  });
});

it("elimina los materiales por defecto y conserva informe, entrevista, pago y credenciales", async () => {
  const { evaluator, company, professional, draft, row, caseId } = await fixture();
  const delivered = await publishReport(env, evaluator, draft, row.version, key(), "Análisis interno");
  const at = new Date().toISOString();
  const file = key();
  const inline = key();
  const objectKey = "tests/evaluations/" + file;
  const payment = "pago-" + key();
  const meeting = "https://example.test/reunion";
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO evaluation_offer (case_id, version, scope, amount_minor, currency, delivery_target, offered_at, approved_at)
      VALUES (?, 1, 'Evaluar SQL', 2000, 'USD', '2026-12-01', ?, ?)
    `).bind(caseId, at, at),
    env.DB.prepare(`
      INSERT INTO evaluation_payment (case_id, offer_version, status, requested_at, payment_reference, paid_at)
      VALUES (?, 1, 'paid', ?, ?, ?)
    `).bind(caseId, at, payment, at),
    env.DB.prepare("UPDATE evaluation_interview SET meeting_url = ? WHERE case_id = ?").bind(meeting, caseId),
    env.DB.prepare(`
      INSERT INTO evaluation_material (id, case_id, kind, state, object_key, file_name, consent_version,
        consent_recorded_at, created_at, available_at)
      VALUES (?, ?, 'pdf', 'available', ?, 'Documento.pdf', 'v1', ?, ?, ?)
    `).bind(file, caseId, objectKey, at, at, at),
    env.DB.prepare(`
      INSERT INTO evaluation_material (id, case_id, kind, state, body_text, consent_version,
        consent_recorded_at, created_at, available_at)
      VALUES (?, ?, 'text', 'available', 'Material escrito', 'v1', ?, ?, ?)
    `).bind(inline, caseId, at, at, at),
  ]);
  const tokenCount = () => env.DB.prepare("SELECT count(*) AS n FROM evaluation_invitation_tokens WHERE case_id = ?")
    .bind(caseId).first<number>("n");
  const tokensBefore = await tokenCount();
  const creation = await createPrivacyRequest(env, professional, { kind: "deletion", reason: "Retirar mis materiales." },
    delivered.version, key());
  expect(await listPrivacyRequests(env, professional)).toMatchObject([{ scope: "materials" }]);
  await resolvePrivacyRequest(env, evaluator, creation.commandId, {
    resolution: "accepted", resolutionNote: "Solo los materiales de entrevista.",
  }, creation.version, key());
  expect(await env.DB.prepare("SELECT id FROM evaluation_material WHERE case_id = ?").bind(caseId).first()).toBeNull();
  expect(await tokenCount()).toBe(tokensBefore);
  expect(await readPublishedReport(env, company)).toMatchObject({ revision: 1 });
  expect(await readCandidateFacts(env, professional)).toEqual(draft.reviewableFacts);
  expect(await env.DB.prepare("SELECT status, meeting_url FROM evaluation_interview WHERE case_id = ?")
    .bind(caseId).first()).toMatchObject({ status: "completed", meeting_url: meeting });
  expect(await env.DB.prepare("SELECT status, payment_reference FROM evaluation_payment WHERE case_id = ?")
    .bind(caseId).first()).toMatchObject({ status: "paid", payment_reference: payment });

  const future = new Date(Date.now() + 181 * 86_400_000);
  const unavailable = { ...env, DOCUMENTS: { async delete() { throw new Error("R2 unavailable"); } } as unknown as R2Bucket };
  const deleted: (string | string[])[] = [];
  const recovered = {
    ...env, DOCUMENTS: { async delete(path: string | string[]) { deleted.push(path); } } as R2Bucket,
  };
  expect((await applyRetention(unavailable, future, false)).approvedDeletions).toEqual({ eligible: 1, purged: 0, failed: 1 });
  const retry = await applyRetention(recovered, future, false);
  expect(retry.approvedDeletions).toEqual({ eligible: 1, purged: 1, failed: 0 });
  expect(retry.purged).toEqual({ invitations: 0, materials: 0, reports: 0 });
  expect(deleted).toEqual([objectKey]);
  expect(await readPublishedReport(env, company)).toMatchObject({ revision: 1 });
});

it("revoca una carga reservada de inmediato y espera su vencimiento antes de borrar en R2", async () => {
  const { evaluator, professional, row, caseId } = await fixture();
  const at = new Date();
  const expires = new Date(at.getTime() + 15 * 60_000);
  const id = key();
  const objectKey = "tests/evaluations/" + id;
  await env.DB.prepare(`
    INSERT INTO evaluation_material (id, case_id, kind, state, object_key, file_name, consent_version,
      consent_recorded_at, reservation_expires_at, created_at)
    VALUES (?, ?, 'pdf', 'reserved', ?, 'Documento.pdf', 'v1', ?, ?, ?)
  `).bind(id, caseId, objectKey, at.toISOString(), expires.toISOString(), at.toISOString()).run();
  const request = await createPrivacyRequest(env, professional, {
    kind: "deletion", scope: "materials", reason: "Elimina la evidencia.",
  }, row.version, key());
  await resolvePrivacyRequest(env, evaluator, request.commandId, {
    resolution: "accepted", resolutionNote: "Evidencia revocada.",
  }, request.version, key());
  expect(await env.DB.prepare("SELECT id FROM evaluation_material WHERE id = ?").bind(id).first()).toBeNull();
  const deleted: (string | string[])[] = [];
  const storage = { ...env, DOCUMENTS: { async delete(path: string | string[]) { deleted.push(path); } } as R2Bucket };
  expect((await applyRetention(storage, at, false)).approvedDeletions.eligible).toBe(0);
  expect((await applyRetention(storage, expires, false)).approvedDeletions.purged).toBe(1);
  expect(deleted).toEqual([objectKey]);
});
