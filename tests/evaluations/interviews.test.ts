import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { beforeAll, expect, it } from "vitest";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import cases from "../../migrations/0040_evaluation_cases.sql?raw";
import invitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import billing from "../../migrations/0042_evaluation_billing.sql?raw";
import interviews from "../../migrations/0043_evaluation_interviews.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import materialQuota from "../../migrations/0050_evaluation_material_quota.sql?raw";
import { createAuth } from "../../workers/auth/auth.ts";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations.ts";
import { createVacancy } from "../../workers/modules/companies/vacancies.ts";
import { readBilling, updateBilling } from "../../workers/modules/evaluations/billing.ts";
import { respondToInvitation } from "../../workers/modules/evaluations/candidates.ts";
import { claimCase, createCase } from "../../workers/modules/evaluations/cases.ts";
import { evaluationInterviewRoutes } from "../../workers/modules/evaluations/interview-http.ts";
import { completeInterview, readInterview, requestInterviewChange, setInterview, withdrawParticipation } from "../../workers/modules/evaluations/interviews.ts";
import { listCaseMaterials, readCaseMaterial, shareCaseMaterial } from "../../workers/modules/evaluations/materials.ts";
import type { CaseAccess, CaseRow } from "../../workers/modules/evaluations/model.ts";
import { replaceCv } from "../../workers/modules/profiles/cv.ts";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles.ts";
import { account, migrate, minimum, upload } from "../profiles/fixture.ts";

beforeAll(async () => {
  await migrate();
  for (const migration of [directory, companies, vacancies, cases, invitations, billing, interviews, invitationUsage, materialQuota]) {
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql.trim())));
  }
});

async function assignedCase({ paid = true } = {}) {
  const [owner, evaluator, candidate] = await Promise.all([account(), account(true), account()]);
  const domain = owner.email.replace("@example.test", ".example.test");
  const organization = await createOrganization(env, owner, {
    name: "Equipo de datos", domain, countryCode: "CA", contactEmail: `contacto@${domain}`,
  });
  await reviewOrganization(env, evaluator, organization.id, {
    status: "verified", reason: "Dominio confirmado", revision: organization.revision,
  });
  const [vacancy, profile] = await Promise.all([
    createVacancy(env, owner, organization.id, {
      title: "Ingeniera de datos", status: "active", level: "senior", responsibilities: "Mantener los pipelines.",
      overlapHours: 4, language: "es", budgetMinMinor: 100, budgetMaxMinor: 200, currency: "USD", modality: "remote_cuba",
    }),
    saveOwnProfile(env, candidate.userId, 0, minimum),
  ]);
  const created = await createCase(env, owner, organization.id, {
    vacancyId: vacancy.id, questions: ["¿Cómo mantendría el pipeline?"],
    candidate: { origin: "profile", profileId: profile.id },
  }, crypto.randomUUID());
  const caseId = created.caseId;
  await claimCase(env, evaluator, caseId, created.version, crypto.randomUUID());
  async function row() {
    const record = await env.DB.prepare("SELECT * FROM evaluation_case WHERE id = ?").bind(caseId).first<CaseRow>();
    if (!record) throw new Error("Missing evaluation fixture");
    return record;
  }
  const employer = async () => ({ audience: "company", case: await row(), actor: owner, role: "owner" }) as const;
  const operator = async () => ({ audience: "evaluator", case: await row(), actor: evaluator }) as const;
  const participant = async () => ({ audience: "candidate", case: await row(), actor: candidate, sessionHash: null }) as const;
  await respondToInvitation(env, await participant(), "accept", (await row()).version, crypto.randomUUID());
  if (paid) {
    await updateBilling(env, await operator(), {
      action: "offer", expectedVersion: (await row()).version,
      scope: "Entrevista", amountMinor: 12500, currency: "USD", deliveryTarget: "2026-12-15",
    }, crypto.randomUUID());
    await updateBilling(env, await employer(), {
      action: "approve", expectedVersion: (await row()).version, offerVersion: 1,
    }, crypto.randomUUID());
    await updateBilling(env, await operator(), {
      action: "request_payment", expectedVersion: (await row()).version,
    }, crypto.randomUUID());
    await updateBilling(env, await operator(), {
      action: "record_payment", expectedVersion: (await row()).version, offerVersion: 1, paymentReference: "payment-" + caseId,
    }, crypto.randomUUID());
  }
  return { caseId, employer, operator, participant, row, candidate, profile };
}

const defaultMeeting = {
  startsAt: "2026-12-03T18:00:00Z", timeZone: "America/Havana", meetingUrl: "https://meet.example.test/sala",
};
function schedule(access: CaseAccess, fields = defaultMeeting, key = crypto.randomUUID()) {
  return setInterview(env, access, { ...fields, expectedVersion: access.case.version }, key);
}

it("impide agendar y completar sin pago conciliado", async () => {
  const fixture = await assignedCase({ paid: false });
  const operator = await fixture.operator();
  await expect(schedule(operator)).rejects.toMatchObject({ status: 409 });
  await expect(completeInterview(env, operator, operator.case.version, crypto.randomUUID()))
    .rejects.toMatchObject({ status: 409 });
  await expect(readInterview(env, operator)).resolves.toEqual({ interview: null });
});

it("reemplaza la cita con un único ganador y conserva el historial sin filtrar el enlace a la empresa", async () => {
  const fixture = await assignedCase();
  const first = await schedule(await fixture.operator());
  const operator = await fixture.operator();
  const results = await Promise.allSettled([
    schedule(operator, { ...defaultMeeting, startsAt: "2026-12-04T18:00:00Z" }),
    schedule(operator, { ...defaultMeeting, startsAt: "2026-12-05T18:00:00Z" }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toMatchObject([{ reason: { status: 409 } }]);
  const { results: history } = await env.DB.prepare(
    "SELECT id, status FROM evaluation_interview WHERE case_id = ? ORDER BY case_version",
  ).bind(fixture.caseId).all();
  expect(history).toEqual([{ id: first.commandId, status: "cancelled" }, { id: expect.any(String), status: "scheduled" }]);
  const company = await readInterview(env, await fixture.employer());
  expect(company?.interview).not.toHaveProperty("meetingUrl");
  await expect(readInterview(env, await fixture.participant())).resolves.toMatchObject({
    interview: { status: "scheduled", meetingUrl: defaultMeeting.meetingUrl },
  });
});

it("marca la solicitud de cambio y permite completar la nueva cita al evaluador", async () => {
  const fixture = await assignedCase();
  const first = await schedule(await fixture.operator());
  const candidate = await fixture.participant();
  await requestInterviewChange(env, candidate, candidate.case.version, crypto.randomUUID());
  await expect(readInterview(env, candidate)).resolves.toMatchObject({
    interview: { id: first.commandId, status: "change_requested", requestedChangeAt: expect.any(String) },
  });
  const operator = await fixture.operator();
  await expect(completeInterview(env, operator, operator.case.version, crypto.randomUUID()))
    .rejects.toMatchObject({ status: 409 });
  await schedule(operator, { ...defaultMeeting, startsAt: "2026-12-05T18:00:00Z" });
  const replacement = await fixture.operator();
  await completeInterview(env, replacement, replacement.case.version, crypto.randomUUID());
  await expect(readInterview(env, await fixture.operator())).resolves.toMatchObject({
    interview: { status: "completed", completedAt: expect.any(String), meetingUrl: null },
  });
  await expect(schedule(await fixture.operator())).rejects.toMatchObject({ status: 409 });
});

it("copia el CV a una evidencia privada con la versión y el consentimiento de origen", async () => {
  const [fixture, other] = await Promise.all([assignedCase(), assignedCase()]);
  const original = "%PDF-1.7 primer CV";
  const source = await replaceCv(env, fixture.candidate.userId, upload(fixture.profile.id, 0, original));
  const candidate = await fixture.participant();
  const shared = await shareCaseMaterial(env, candidate, { kind: "cv" });
  await replaceCv(env, fixture.candidate.userId, upload(fixture.profile.id, 1, "%PDF-1.7 segundo CV"));
  const file = await readCaseMaterial(env, await fixture.operator(), shared.id);
  expect(file?.headers.get("Content-Disposition")).toContain("attachment;");
  expect(file?.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(new TextDecoder().decode(await file?.arrayBuffer())).toBe(original);
  expect(await env.DB.prepare(
    "SELECT source_cv_id, source_cv_version, consent_version FROM evaluation_material WHERE id = ?",
  ).bind(shared.id).first()).toMatchObject({ source_cv_id: source.id, source_cv_version: 1, consent_version: expect.any(String) });
  await expect(readCaseMaterial(env, await fixture.employer(), shared.id)).resolves.toBeNull();
  await expect(readCaseMaterial(env, await other.operator(), shared.id)).resolves.toBeNull();
  expect(shared).not.toHaveProperty("objectKey");
});

it("guarda aportes de texto y enlaces HTTPS con consentimiento vigente", async () => {
  const fixture = await assignedCase({ paid: false });
  const candidate = await fixture.participant();
  const input = await shareCaseMaterial(env, candidate, { kind: "text", text: "  Experiencia con SQL. " });
  const link = await shareCaseMaterial(env, candidate, { kind: "reference", url: "https://example.test/referencia" });
  for (const url of ["http://example.test", "un texto sin URL", "https://usuario@example.test"]) {
    await expect(shareCaseMaterial(env, candidate, { kind: "reference", url })).rejects.toMatchObject({ status: 400 });
  }
  expect(input.text).toBe("Experiencia con SQL.");
  await expect(listCaseMaterials(env, await fixture.operator())).resolves.toEqual(expect.arrayContaining([input, link]));
  await expect(listCaseMaterials(env, await fixture.employer())).resolves.toBeNull();
});

it("bloquea la evidencia vencida aunque la purga esté desactivada", async () => {
  const fixture = await assignedCase();
  const shared = await shareCaseMaterial(env, await fixture.participant(), {
    kind: "pdf", file: new File(["%PDF-1.7 evidencia"], "ejercicio.pdf", { type: "application/pdf" }),
  });
  const closedAt = new Date(Date.now() - 91 * 24 * 60 * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE evaluation_case SET case_status = 'delivered' WHERE id = ?").bind(fixture.caseId),
    env.DB.prepare(`
      INSERT INTO audit_event (id, entity_type, entity_id, action, at)
      VALUES (?, 'evaluation_case', ?, 'evaluation.report.published', ?)
    `).bind(crypto.randomUUID(), fixture.caseId, closedAt),
  ]);
  const operator = await fixture.operator();
  await expect(listCaseMaterials(env, operator)).resolves.toEqual([]);
  await expect(readCaseMaterial(env, operator, shared.id)).resolves.toBeNull();
});

it("vuelve a comprobar el consentimiento tras leer el objeto privado", async () => {
  const fixture = await assignedCase({ paid: false });
  const candidate = await fixture.participant();
  const shared = await shareCaseMaterial(env, candidate, {
    kind: "pdf", file: new File(["%PDF-1.7 evidencia"], "ejercicio.pdf", { type: "application/pdf" }),
  });
  const race = {
    ...env,
    DOCUMENTS: {
      get: async (key: string) => {
        const object = await env.DOCUMENTS.get(key);
        await withdrawParticipation(env, candidate, candidate.case.version, crypto.randomUUID());
        return object;
      },
    } as R2Bucket,
  };
  await expect(readCaseMaterial(race, await fixture.operator(), shared.id)).resolves.toBeNull();
});

it("recibe el PDF multipart del candidato y lo sirve como adjunto autenticado", async () => {
  const fixture = await assignedCase({ paid: false });
  const { userId, email } = fixture.candidate;
  const password = "Clave local para esta prueba";
  await env.DB.prepare(`
    INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
    VALUES (?, ?, 'credential', ?, ?, 0, 0)
  `).bind(crypto.randomUUID(), userId, userId, await hashPassword(password)).run();
  const signIn = await createAuth(env, createExecutionContext()).handler(new Request(
    `${env.APP_ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.APP_ORIGIN, "CF-Connecting-IP": "192.0.2.81" },
      body: JSON.stringify({ email, password }),
    },
  ));
  expect(signIn.status).toBe(200);
  const cookie = signIn.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  const path = `/evaluaciones/${fixture.caseId}/candidato/materiales`;
  const form = new FormData();
  form.set("file", new File(["%PDF-1.7 evidencia"], "ejercicio.pdf", { type: "application/pdf" }));
  const uploaded = await evaluationInterviewRoutes.request(path, {
    method: "POST", headers: { Origin: env.APP_ORIGIN, Cookie: cookie }, body: form,
  }, env);
  expect(uploaded.status, await uploaded.clone().text()).toBe(201);
  const { id } = await uploaded.json<{ id: string }>();
  const attachment = await evaluationInterviewRoutes.request(`${path}/${id}`, { headers: { Cookie: cookie } }, env);
  expect(attachment.status).toBe(200);
  expect(attachment.headers.get("Cache-Control")).toBe("private, no-store");
  expect(attachment.headers.get("Content-Disposition")).toContain("attachment;");
  expect(new TextDecoder().decode(await attachment.arrayBuffer())).toBe("%PDF-1.7 evidencia");
  expect((await evaluationInterviewRoutes.request(`${path}/${id}`, undefined, env)).status).toBe(404);
});

it("limita la cantidad de materiales por evaluación con solicitudes concurrentes", async () => {
  const fixture = await assignedCase();
  const candidate = await fixture.participant();
  const writes = await Promise.allSettled(Array.from({ length: 21 }, (_, index) =>
    shareCaseMaterial(env, candidate, { kind: "text", text: `Evidencia ${index + 1}` }),
  ));
  expect(writes.filter((write) => write.status === "fulfilled")).toHaveLength(20);
  const rejected = writes.find((write) => write.status === "rejected");
  expect(rejected?.reason).toMatchObject({ status: 429, code: "evaluation_material_limit" });
  expect(await listCaseMaterials(env, candidate)).toHaveLength(20);
});

it("cuenta los adjuntos anteriores y los que tienen una reserva activa dentro del límite de bytes", async () => {
  const fixture = await assignedCase();
  const candidate = await fixture.participant();
  const now = new Date().toISOString();
  const reservation = new Date(Date.now() + 60_000).toISOString();
  const reservedId = crypto.randomUUID();
  await env.DB.batch(Array.from({ length: 5 }, (_, index) => {
    const reserved = index === 4;
    const id = reserved ? reservedId : crypto.randomUUID();
    return env.DB.prepare(`
      INSERT INTO evaluation_material (id, case_id, kind, state, object_key, file_name, consent_version,
        consent_recorded_at, reservation_expires_at, created_at, available_at, attachment_bytes)
      VALUES (?, ?, 'pdf', ?, ?, 'prueba.pdf', 'test', ?, ?, ?, ?, ?)
    `).bind(id, fixture.caseId, reserved ? "reserved" : "available", `evaluation-materials/${id}`,
      now, reserved ? reservation : null, now, reserved ? null : now, reserved ? 5 * 1024 * 1024 : null);
  }));
  const file = new File(["%PDF-1.7 evidencia"], "ejercicio.pdf", { type: "application/pdf" });
  await expect(shareCaseMaterial(env, candidate, { kind: "pdf", file }))
    .rejects.toMatchObject({ status: 429, code: "evaluation_material_limit" });
  await env.DB.prepare("UPDATE evaluation_material SET state = 'abandoned' WHERE id = ?").bind(reservedId).run();
  const uploaded = await shareCaseMaterial(env, candidate, { kind: "pdf", file });
  expect(await env.DB.prepare("SELECT attachment_bytes FROM evaluation_material WHERE id = ?").bind(uploaded.id).first("attachment_bytes"))
    .toBe(file.size);
});

it("impide publicar una carga concurrente con el retiro y conserva el cobro conciliado", async () => {
  const fixture = await assignedCase();
  const operator = await fixture.operator();
  await schedule(operator);
  const candidate = await fixture.participant();
  let abandonedKey: string | undefined;
  const race = {
    ...env,
    DOCUMENTS: {
      put: async (key: string, bytes: ArrayBuffer) => {
        abandonedKey = key;
        const object = await env.DOCUMENTS.put(key, bytes);
        await withdrawParticipation(env, candidate, candidate.case.version, crypto.randomUUID());
        return object;
      },
      delete: env.DOCUMENTS.delete.bind(env.DOCUMENTS),
    } as R2Bucket,
  };
  await expect(shareCaseMaterial(race, candidate, {
    kind: "pdf", file: new File(["%PDF-1.7 evidencia"], "ejercicio.pdf", { type: "application/pdf" }),
  })).rejects.toMatchObject({ status: 409 });
  expect(abandonedKey).toBeDefined();
  expect(await env.DOCUMENTS.get(abandonedKey!)).toBeNull();
  expect(await env.DB.prepare("SELECT state FROM evaluation_material WHERE object_key = ?").bind(abandonedKey).first())
    .toEqual({ state: "abandoned" });
  await expect(listCaseMaterials(env, operator)).resolves.toEqual([]);
  await expect(readInterview(env, operator)).resolves.toMatchObject({
    interview: { status: "cancelled", meetingUrl: null },
  });
  await expect(readBilling(env, await fixture.employer())).resolves.toMatchObject({
    payment: { status: "refund_pending", paymentReference: "payment-" + fixture.caseId },
  });
  await expect(schedule(await fixture.operator())).rejects.toMatchObject({ status: 409 });
});
