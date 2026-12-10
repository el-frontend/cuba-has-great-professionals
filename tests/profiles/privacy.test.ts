import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import contact from "../../migrations/0033_contact.sql?raw";
import cases from "../../migrations/0040_evaluation_cases.sql?raw";
import invitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import billing from "../../migrations/0042_evaluation_billing.sql?raw";
import interviews from "../../migrations/0043_evaluation_interviews.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import { createVacancy } from "../../workers/modules/companies/vacancies";
import { createCase } from "../../workers/modules/evaluations/cases";
import { readCompanyAccess } from "../../workers/modules/companies/access";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations";
import { reportThread, reviewReport, startThread } from "../../workers/modules/contact/threads";
import {
  readProfileContactTarget,
  readSearchableProfile,
  saveOwnProfile,
} from "../../workers/modules/profiles/profiles";
import { purgeDetachedProfileCvs, readOwnedCv, replaceCv } from "../../workers/modules/profiles/cv";
import {
  recordProfileEvidence,
  consentEvidence,
  requestProfileRemoval,
  resolveProfileRemoval,
  listRemovals,
} from "../../workers/modules/profiles/privacy";
import { account, migrate, minimum, upload } from "./fixture";
beforeAll(async () => {
  await migrate();
  for (const migration of [directory, companies, vacancies, contact, cases, invitations, billing, interviews, invitationUsage]) {
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement.trim())));
  }
});
it("condiciona evidencia al operador, al dato vigente y al consentimiento", async () => {
  const owner = await account(),
    operator = await account(true);
  const draft = await saveOwnProfile(env, owner.userId, 0, minimum);
  const evidence = { field: "skills", value: "SQL", scope: "Prueba de consultas", profileRevision: 1 };
  await expect(recordProfileEvidence(env, owner, draft.id, evidence)).rejects.toMatchObject({ status: 403 });
  const { id } = await recordProfileEvidence(env, operator, draft.id, evidence);
  expect((await readSearchableProfile(env, draft.id))?.evidence).toEqual([]);
  await consentEvidence(env, owner.userId, id, true);
  expect((await readSearchableProfile(env, draft.id))?.evidence[0]).toMatchObject({
    field: "skills",
    value: "SQL",
  });
  await saveOwnProfile(env, owner.userId, 1, { ...minimum, expectedProfileId: draft.id, skills: ["Go"] });
  expect((await readSearchableProfile(env, draft.id))?.evidence).toEqual([]);
  await saveOwnProfile(env, owner.userId, 2, { ...minimum, expectedProfileId: draft.id });
  expect((await readSearchableProfile(env, draft.id))?.evidence).toEqual([]);
});
it("retira permisos en la misma transacción y permite resolver tras purgar los archivos", async () => {
  const owner = await account(),
    operator = await account(true);
  const draft = await saveOwnProfile(env, owner.userId, 0, minimum);
  await replaceCv(env, owner.userId, upload(draft.id, 0));
  const removal = await requestProfileRemoval(env, owner.userId, new Date(), draft.id);
  expect(await requestProfileRemoval(env, owner.userId, new Date(), draft.id)).toEqual(removal);
  expect(await readOwnedCv(env, owner.userId)).toBeNull();
  expect(await readProfileContactTarget(env, draft.id)).toBeNull();
  expect(await readSearchableProfile(env, draft.id)).toBeNull();
  await expect(
    saveOwnProfile(env, owner.userId, 2, { ...minimum, expectedProfileId: draft.id }),
  ).rejects.toThrow();
  await expect(resolveProfileRemoval(env, operator, removal.id)).rejects.toMatchObject({ status: 409 });
  await purgeDetachedProfileCvs(env, new Date());
  await resolveProfileRemoval(env, operator, removal.id);
  expect(
    await env.DB.prepare("SELECT id FROM professional_profile WHERE id=?").bind(draft.id).first(),
  ).toBeNull();
});
it("un cambio de proyecto retira la evidencia y una cuenta distinta no puede compartirla", async () => {
  const owner = await account(),
    operator = await account(true),
    other = await account();
  const project = {
    id: crypto.randomUUID(),
    name: "Buscador",
    url: "https://example.test/portafolio",
    technologies: ["Go"],
    contribution: "Interfaz",
    outcome: "Primer lanzamiento",
  };
  const p = await saveOwnProfile(env, owner.userId, 0, { ...minimum, projects: [project] });
  const evidence = {
    field: "projects",
    value: project.url,
    scope: "Autoría de la interfaz",
    profileRevision: 1,
  };
  const { id } = await recordProfileEvidence(env, operator, p.id, evidence);
  await expect(consentEvidence(env, other.userId, id, true)).rejects.toMatchObject({ status: 404 });
  await consentEvidence(env, owner.userId, id, true);
  expect((await readSearchableProfile(env, p.id))?.evidence).toEqual([]);
  await saveOwnProfile(env, owner.userId, 1, {
    ...minimum,
    expectedProfileId: p.id,
    shareProjects: true,
    projects: [project],
  });
  expect((await readSearchableProfile(env, p.id))?.evidence).toHaveLength(1);
  await expect(recordProfileEvidence(env, operator, p.id, evidence)).rejects.toMatchObject({ status: 409 });
  await saveOwnProfile(env, owner.userId, 2, {
    expectedProfileId: p.id,
    ...minimum,
    shareProjects: true,
    projects: [{ ...project, contribution: "Arquitectura" }],
  });
  expect((await readSearchableProfile(env, p.id))?.evidence).toEqual([]);
  const row = await env.DB.prepare(
    "SELECT operator_id,verified_at,consent,invalidated_at FROM profile_evidence WHERE id=?",
  )
    .bind(id)
    .first();
  expect(row).toMatchObject({
    operator_id: operator.userId,
    consent: 0,
    verified_at: expect.any(String),
    invalidated_at: expect.any(String),
  });
});
it("un CV en vuelo al solicitar el retiro no puede publicarse posteriormente", async () => {
  const owner = await account(),
    operator = await account(true);
  const draft = await saveOwnProfile(env, owner.userId, 0, minimum);
  let started!: () => void, finish!: () => void;
  const uploading = new Promise<void>((r) => {
    started = r;
  });
  const gate = new Promise<void>((r) => {
    finish = r;
  });
  const slow = {
    ...env,
    DOCUMENTS: {
      async put(key: string, bytes: Uint8Array) {
        started();
        await gate;
        return env.DOCUMENTS.put(key, bytes);
      },
      async delete(key: string) {
        return env.DOCUMENTS.delete(key);
      },
    } as unknown as R2Bucket,
  };
  const task = replaceCv(slow, owner.userId, upload(draft.id, 0));
  await uploading;
  const { id } = await requestProfileRemoval(env, owner.userId, new Date(), draft.id);
  await expect(resolveProfileRemoval(env, operator, id)).rejects.toMatchObject({ status: 409 });
  finish();
  await expect(task).rejects.toMatchObject({ status: 409 });
  expect(await readOwnedCv(env, owner.userId)).toBeNull();
  await purgeDetachedProfileCvs(env, new Date());
  await resolveProfileRemoval(env, operator, id);
});
it("rechaza una pestaña del perfil eliminado aunque coincidan las revisiones del nuevo", async () => {
  const { userId } = await account(),
    operator = await account(true);
  const old = await saveOwnProfile(env, userId, 0, minimum);
  const request = await requestProfileRemoval(env, userId, new Date(), old.id);
  await resolveProfileRemoval(env, operator, request.id);
  const fresh = await saveOwnProfile(env, userId, 0, { ...minimum, displayName: "Nuevo" });
  expect(fresh.revision).toBe(old.revision);
  await expect(
    saveOwnProfile(env, userId, old.revision, { ...minimum, expectedProfileId: old.id }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(replaceCv(env, userId, upload(old.id, 0))).rejects.toMatchObject({ status: 409 });
  const cv = await replaceCv(env, userId, upload(fresh.id, 0));
  const { deleteCv } = await import("../../workers/modules/profiles/cv");
  await expect(deleteCv(env, userId, cv.version, old.id)).rejects.toMatchObject({ status: 409 });
  await expect(requestProfileRemoval(env, userId, new Date(), old.id)).rejects.toMatchObject({ status: 409 });
  expect((await readSearchableProfile(env, fresh.id))?.displayName).toBe("Nuevo");
  expect((await readOwnedCv(env, userId))?.id).toBe(cv.id);
});
it("una comprobación distingue por UUID dos proyectos con la misma URL", async () => {
  const { userId } = await account(),
    operator = await account(true);
  const a = {
    id: crypto.randomUUID(),
    name: "Proyecto A",
    url: "https://example.test/proyectos",
    contribution: "A",
    technologies: [],
    outcome: "A",
  };
  const b = { ...a, id: crypto.randomUUID(), name: "Proyecto B" };
  const profile = await saveOwnProfile(env, userId, 0, { ...minimum, projects: [a, b], shareProjects: true });
  const check = {
    field: "projects",
    value: a.url,
    scope: "Comprobación del segundo proyecto",
    profileRevision: 1,
  };
  await expect(recordProfileEvidence(env, operator, profile.id, check)).rejects.toMatchObject({
    status: 400,
  });
  const result = await recordProfileEvidence(env, operator, profile.id, { ...check, value: b.id });
  await consentEvidence(env, userId, result.id, true);
  const update = { ...minimum, expectedProfileId: profile.id, shareProjects: true };
  await saveOwnProfile(env, userId, 1, { ...update, projects: [b, { ...a, name: "A2" }] });
  expect((await readSearchableProfile(env, profile.id))?.evidence).toMatchObject([
    { field: "projects." + b.id, value: b.url },
  ]);
  await saveOwnProfile(env, userId, 2, { ...update, projects: [a, { ...b, outcome: "Nuevo resultado" }] });
  expect((await readSearchableProfile(env, profile.id))?.evidence).toEqual([]);
});


it("retira el perfil inmediatamente y conserva un reporte pendiente hasta que operación lo revise", async () => {
  const [professional, employer, operator] = await Promise.all([account(), account(), account(true)]);
  const profile = await saveOwnProfile(env, professional.userId, 0, minimum);
  const organization = await createOrganization(env, employer, {
    name: "Empresa", domain: "empresa.example.test", countryCode: "ES", contactEmail: employer.email,
  });
  await reviewOrganization(env, operator, organization.id, {
    status: "verified", reason: "Dominio verificado", revision: organization.revision,
  });
  const access = await readCompanyAccess(env, employer, organization.id);
  if (!access) throw new Error("Falta acceso de prueba.");
  const thread = await startThread(env, access, {
    profileId: profile.id, body: "Mensaje de prueba", requestId: crypto.randomUUID(),
  });
  const report = await reportThread(env, { kind: "professional", userId: professional.userId }, thread.id, { reason: "Revisar mensaje" });
  const removal = await requestProfileRemoval(env, professional.userId, new Date(), profile.id);
  expect(await readSearchableProfile(env, profile.id)).toBeNull();
  expect((await listRemovals(env, operator)).find((row) => row.id === removal.id)?.hasPendingContactReport).toBe(1);
  await expect(resolveProfileRemoval(env, operator, removal.id)).rejects.toMatchObject({ status: 409, code: "contact_report_pending" });
  await reviewReport(env, operator, report.id, { action: "resolve", reason: "Revisión completada" });
  await resolveProfileRemoval(env, operator, removal.id);
  expect(await env.DB.prepare("SELECT id FROM professional_profile WHERE id=?").bind(profile.id).first()).toBeNull();
});


it("muestra los casos con materiales compartidos antes de resolver el retiro del perfil", async () => {
  const [professional, employer, operator] = await Promise.all([account(), account(), account(true)]);
  const profile = await saveOwnProfile(env, professional.userId, 0, minimum);
  const organization = await createOrganization(env, employer, {
    name: "Empresa de evaluación", domain: "evaluacion.example.test", countryCode: "ES", contactEmail: employer.email,
  });
  await reviewOrganization(env, operator, organization.id, {
    status: "verified", reason: "Dominio verificado", revision: organization.revision,
  });
  const vacancy = await createVacancy(env, employer, organization.id, {
    title: "Ingeniera de datos", status: "active", level: "senior", responsibilities: "Diseñar modelos analíticos",
    required: ["SQL"], preferred: [], language: "es", overlapHours: 2, budgetMinMinor: 100, budgetMaxMinor: 200,
    currency: "EUR", modality: "remote_cuba",
  });
  const { caseId } = await createCase(env, employer, organization.id, {
    vacancyId: vacancy.id, questions: ["¿Cómo comprobaste un cambio de esquema?"],
    candidate: { origin: "profile", profileId: profile.id },
  }, crypto.randomUUID());
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE evaluation_case SET participation = 'accepted' WHERE id = ?").bind(caseId),
    env.DB.prepare(`
      INSERT INTO evaluation_material
        (id, case_id, kind, state, body_text, consent_version, consent_recorded_at, created_at, available_at)
      VALUES (?, ?, 'text', 'available', 'Evidencia independiente del perfil', 'test', ?, ?, ?)
    `).bind(crypto.randomUUID(), caseId, at, at, at),
  ]);
  const { id } = await requestProfileRemoval(env, professional.userId, new Date(), profile.id);
  const listing = await listRemovals(env, operator);
  expect(listing.find((row) => row.id === id)?.evaluationCaseIds).toEqual([caseId]);
  await expect(resolveProfileRemoval(env, operator, id)).rejects.toMatchObject({ status: 409, code: "evaluation_materials_pending" });
  await resolveProfileRemoval(env, operator, id, true);
  expect(await env.DB.prepare("SELECT state FROM evaluation_material WHERE case_id = ?").bind(caseId).first()).toEqual({ state: "available" });
  expect(await env.DB.prepare(`
    SELECT actor_id FROM audit_event WHERE entity_id = ? AND action = 'profile.removal.evaluation_materials_reviewed'
  `).bind(id).first("actor_id")).toBe(operator.userId);
});
