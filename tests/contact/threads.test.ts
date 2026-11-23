import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import contact from "../../migrations/0033_contact.sql?raw";
import { readCompanyAccess } from "../../workers/modules/companies/access.ts";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations.ts";
import { createVacancy } from "../../workers/modules/companies/vacancies.ts";
import {
  closeThread, listReports, listThreads, readReport, readThread, replyToThread,
  reportThread, reviewReport, startThread,
} from "../../workers/modules/contact/threads.ts";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles.ts";
import { account, migrate, minimum } from "../profiles/fixture.ts";

beforeAll(async () => {
  await migrate();
  for (const migration of [directory, companies, vacancies, contact]) {
    await env.DB.batch(migration.split(";").map((sql) => sql.trim()).filter(Boolean).map((sql) => env.DB.prepare(sql)));
  }
});

async function company() {
  const [owner, operator] = await Promise.all([account(), account(true)]);
  const domain = owner.email.replace("@example.test", ".example.test");
  const created = await createOrganization(env, owner, {
    name: "Empresa de prueba", domain, countryCode: "CA", contactEmail: `contacto@${domain}`,
  });
  const org = await reviewOrganization(env, operator, created.id, {
    status: "verified", reason: "Dominio confirmado", revision: created.revision,
  });
  const access = await readCompanyAccess(env, owner, org.id);
  if (!access) throw new Error("Fixture membership missing");
  return { owner, operator, org, access, participant: { kind: "company" as const, orgId: org.id, userId: owner.userId } };
}

async function professional() {
  const actor = await account();
  const profile = await saveOwnProfile(env, actor.userId, 0, minimum);
  return { actor, profile, participant: { kind: "professional" as const, userId: actor.userId } };
}

function firstMessage(profileId: string) {
  return { profileId, body: "¿Te interesa conversar sobre nuestro equipo?", requestId: crypto.randomUUID() };
}

function beforeNextBatch(change: () => Promise<unknown>): Env {
  return {
    ...env,
    DB: {
      prepare: env.DB.prepare.bind(env.DB),
      batch: async (statements) => {
        await change();
        return env.DB.batch(statements);
      },
    } as D1Database,
  };
}

async function messageMail(messageId: string) {
  const mail = await env.DB.prepare("SELECT id, iv, ciphertext FROM mail_outbox WHERE event_key = ?")
    .bind(`contact-message:${messageId}`).first<{ id: string; iv: string; ciphertext: string }>();
  if (!mail) throw new Error("Notification missing");
  const bytes = (encoded: string) => Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", bytes(env.MAIL_ENCRYPTION_KEY), "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: bytes(mail.iv), additionalData: new TextEncoder().encode(mail.id),
  }, key, bytes(mail.ciphertext));
  return JSON.parse(new TextDecoder().decode(plaintext)) as { to: string[]; subject: string; text: string };
}

function hasMail(messageId: string) {
  return env.DB.prepare("SELECT 1 FROM mail_outbox WHERE event_key = ?").bind(`contact-message:${messageId}`).first();
}

it("conserva un hilo, un mensaje y un aviso mínimo al reintentar el mismo primer contacto simultáneamente", async () => {
  const [{ access, participant: employer }, { actor, profile, participant }] = await Promise.all([company(), professional()]);
  const input = firstMessage(profile.id);
  const [first, retry] = await Promise.all([startThread(env, access, input), startThread(env, access, input)]);
  expect(first).toEqual(retry);
  expect(await listThreads(env, employer)).toEqual([first]);
  const { thread, messages } = await readThread(env, participant, first.id);
  expect(thread).toMatchObject({ id: first.id, organizationName: "Empresa de prueba", professionalName: "Sol", status: "open" });
  expect(messages).toMatchObject([{ body: input.body, author: "company" }]);
  expect(await messageMail(messages[0].id)).toMatchObject({
    to: [actor.email],
    text: `Inicia sesión en ElFrontend Talento para leer el mensaje.\n\n${env.APP_ORIGIN}/perfil/contactos/${first.id}`,
  });
  const count = await env.DB.prepare("SELECT count(*) AS total FROM mail_outbox WHERE event_key LIKE 'contact-message:%'").first("total");
  expect(count).toBe(1);
});

it("rechaza un contacto para un perfil que retiró permiso y conserva el hilo iniciado antes", async () => {
  const [{ access }, { access: otherCompany }, { actor, profile, participant }] = await Promise.all([company(), company(), professional()]);
  const input = firstMessage(profile.id);
  const existing = await startThread(env, access, input);
  await saveOwnProfile(env, actor.userId, profile.revision, { ...minimum, contactAllowed: false, expectedProfileId: profile.id });
  await expect(startThread(env, otherCompany, firstMessage(profile.id))).rejects.toMatchObject({ status: 404 });
  await expect(startThread(env, access, input)).resolves.toMatchObject({ id: existing.id });
  await expect(readThread(env, participant, existing.id)).resolves.toMatchObject({ thread: { id: existing.id } });
  await expect(replyToThread(env, participant, existing.id, { body: "Sí, podemos conversar.", requestId: crypto.randomUUID() }))
    .resolves.toMatchObject({ author: "professional" });
});

it("verifica el permiso nuevamente dentro del lote de primer contacto", async () => {
  const [{ access, participant }, { actor, profile }] = await Promise.all([company(), professional()]);
  const racingEnv = beforeNextBatch(() => saveOwnProfile(env, actor.userId, profile.revision, {
    ...minimum, contactAllowed: false, expectedProfileId: profile.id,
  }));
  await expect(startThread(racingEnv, access, firstMessage(profile.id))).rejects.toMatchObject({ status: 404 });
  expect(await listThreads(env, participant)).toEqual([]);
});

it("impide iniciar el contacto si se retira la membresía inmediatamente antes de guardar", async () => {
  const [{ access }, { profile, participant }] = await Promise.all([company(), professional()]);
  const racingEnv = beforeNextBatch(() => env.DB.prepare(
    "DELETE FROM organization_member WHERE org_id = ? AND user_id = ?",
  ).bind(access.orgId, access.userId).run());
  await expect(startThread(racingEnv, access, firstMessage(profile.id))).rejects.toMatchObject({ status: 404 });
  expect(await listThreads(env, participant)).toEqual([]);
});

it("asocia únicamente una vacante activa de la propia organización", async () => {
  const [{ access, org, owner }, { org: other, owner: otherOwner }, { profile }] =
    await Promise.all([company(), company(), professional()]);
  const active = {
    title: "Ingeniera de datos", status: "active", level: "senior", responsibilities: "Mantener los pipelines.",
    overlapHours: 4, language: "es", budgetMinMinor: 100, budgetMaxMinor: 200, currency: "USD", modality: "remote_cuba",
  };
  const [draft, external, internal] = await Promise.all([
    createVacancy(env, owner, org.id, { title: "Borrador" }),
    createVacancy(env, otherOwner, other.id, active),
    createVacancy(env, owner, org.id, active),
  ]);
  const input = firstMessage(profile.id);
  for (const vacancyId of [draft.id, external.id]) {
    await expect(startThread(env, access, { ...input, vacancyId })).rejects.toMatchObject({ status: 404 });
  }
  await expect(startThread(env, access, { ...input, vacancyId: internal.id })).resolves.toMatchObject({ vacancyId: internal.id });
});

it("admite de uno a dos mil caracteres de texto", async () => {
  const [{ access }, { profile, participant }] = await Promise.all([company(), professional()]);
  const input = firstMessage(profile.id);
  for (const body of [" ", "a".repeat(2001), "Texto\0oculto"]) {
    await expect(startThread(env, access, { ...input, body })).rejects.toMatchObject({ status: 400 });
  }
  const body = "🎉".repeat(2000);
  const thread = await startThread(env, access, { ...input, body });
  await expect(readThread(env, participant, thread.id)).resolves.toMatchObject({ messages: [{ body }] });
});

it("impide leer a terceros y deja el hilo cerrado disponible y de solo lectura", async () => {
  const [{ access, participant: employer }, { profile, participant }, { participant: outsider }] =
    await Promise.all([company(), professional(), professional()]);
  const thread = await startThread(env, access, firstMessage(profile.id));
  await expect(readThread(env, outsider, thread.id)).rejects.toMatchObject({ status: 404 });
  await expect(closeThread(env, participant, thread.id)).resolves.toMatchObject({ status: "closed" });
  await expect(readThread(env, employer, thread.id)).resolves.toMatchObject({ thread: { status: "closed" } });
  await expect(replyToThread(env, employer, thread.id, { body: "¿Seguimos?", requestId: crypto.randomUUID() }))
    .rejects.toMatchObject({ status: 409, code: "thread_closed" });
});

it("rechaza peticiones con el mismo identificador y contenido distinto, así como un segundo inicio", async () => {
  const [{ access }, { profile }] = await Promise.all([company(), professional()]);
  const input = firstMessage(profile.id);
  await startThread(env, access, input);
  await expect(startThread(env, access, { ...input, body: "Otro mensaje" }))
    .rejects.toMatchObject({ status: 409, code: "request_conflict" });
  await expect(startThread(env, access, firstMessage(profile.id))).rejects.toMatchObject({ status: 409, code: "thread_exists" });
});

it("aplica diez contactos nuevos por organización en el día UTC bajo concurrencia", async () => {
  const { access, participant } = await company();
  const profiles = await Promise.all(Array.from({ length: 11 }, () => professional()));
  const day = new Date("2026-11-22T14:00:00Z");
  const results = await Promise.allSettled(profiles.map(({ profile }) => startThread(env, access, firstMessage(profile.id), day)));
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(10);
  const failures = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
  expect(failures).toMatchObject([{ status: 429, code: "contact_limit" }]);
  expect(await listThreads(env, participant)).toHaveLength(10);
  const remaining = profiles[results.findIndex(({ status }) => status === "rejected")];
  await expect(startThread(env, access, firstMessage(remaining.profile.id), new Date("2026-11-23T00:00:00Z")))
    .resolves.toMatchObject({ profileId: remaining.profile.id });
});

it("reintenta una respuesta y avisa al dueño verificado sin incluir el texto compartido", async () => {
  const [{ access, org, owner, participant: employer }, { profile, participant }] = await Promise.all([company(), professional()]);
  const thread = await startThread(env, access, firstMessage(profile.id));
  const input = { body: "Puedes escribirme a sol@example.test", requestId: crypto.randomUUID() };
  const [reply, retry] = await Promise.all([replyToThread(env, participant, thread.id, input), replyToThread(env, participant, thread.id, input)]);
  expect(reply).toEqual(retry);
  const { messages } = await readThread(env, employer, thread.id);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ id: reply.id, author: "professional", body: input.body });
  expect(await messageMail(reply.id)).toMatchObject({
    to: [owner.email],
    text: `Inicia sesión en ElFrontend Talento para leer el mensaje.\n\n${env.APP_ORIGIN}/organizaciones/${org.id}/contactos/${thread.id}`,
  });
});

it("conserva mensajes de ambos lados y limita cada dirección a un aviso por quince minutos", async () => {
  const [{ access, participant: employer }, { profile, participant }] = await Promise.all([company(), professional()]);
  const at = new Date("2026-11-22T14:00:00Z");
  const thread = await startThread(env, access, firstMessage(profile.id), at);
  const reply = (sender: typeof participant | typeof employer, minute: number) => replyToThread(env, sender, thread.id,
    { body: `Mensaje del minuto ${minute}`, requestId: crypto.randomUUID() }, new Date(at.getTime() + minute * 60_000));
  const quietCompany = await reply(employer, 1);
  expect(await hasMail(quietCompany.id)).toBe(null);

  const concurrent = await Promise.all([reply(participant, 2), reply(participant, 2)]);
  const companyNotices = await Promise.all(concurrent.map(({ id }) => hasMail(id)));
  expect(companyNotices.filter(Boolean)).toHaveLength(1);

  const laterCompany = await reply(employer, 15);
  const laterProfessional = await reply(participant, 17);
  expect((await messageMail(laterCompany.id)).to).toHaveLength(1);
  expect((await messageMail(laterProfessional.id)).to).toHaveLength(1);
  expect((await readThread(env, participant, thread.id)).messages).toHaveLength(6);
});

it("conserva la respuesta sin avisar al dueño que pierde acceso antes de encolar", async () => {
  const [{ access, org, owner }, { profile, participant }, successor] = await Promise.all([company(), professional(), account()]);
  const thread = await startThread(env, access, firstMessage(profile.id));
  const racingEnv = beforeNextBatch(() => env.DB.batch([
    env.DB.prepare("DELETE FROM organization_member WHERE org_id = ? AND user_id = ?").bind(org.id, owner.userId),
    env.DB.prepare("INSERT INTO organization_member (org_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)")
      .bind(org.id, successor.userId, new Date().toISOString()),
  ]));
  const response = (nextEnv: Env, body: string) =>
    replyToThread(nextEnv, participant, thread.id, { body, requestId: crypto.randomUUID() });
  const quiet = await response(racingEnv, "Podemos conversar.");
  expect(await hasMail(quiet.id)).toBe(null);
  const notified = await response(env, "Mañana tengo disponibilidad.");
  expect((await messageMail(notified.id)).to).toEqual([successor.email]);
  expect((await readThread(env, participant, thread.id)).messages).toHaveLength(3);
});

it("restringe la revisión a operación y suspende a la empresa junto con el reporte", async () => {
  const [{ access, org, owner, operator, participant: employer }, { profile, participant }, { profile: another }] =
    await Promise.all([company(), professional(), professional()]);
  const thread = await startThread(env, access, firstMessage(profile.id));
  const report = await reportThread(env, participant, thread.id, { reason: "Mensaje inapropiado" });
  await expect(readThread(env, employer, thread.id)).resolves.toMatchObject({ thread: { status: "closed" } });
  await expect(listReports(env, owner)).rejects.toMatchObject({ status: 403 });
  await expect(readReport(env, operator, report.id)).resolves.toMatchObject({ report, messages: [{ author: "company" }] });
  const decision = { action: "suspend", reason: "Incumplimiento confirmado" };
  await expect(reviewReport(env, operator, report.id, decision)).resolves.toMatchObject({
    status: "suspended", reviewReason: decision.reason,
  });
  const publicReason = await env.DB.prepare("SELECT review_reason FROM organization WHERE id = ?")
    .bind(org.id).first("review_reason");
  expect(publicReason).toBe("Suspensión por revisión de un reporte de contacto.");
  const receipt = await reportThread(env, participant, thread.id, { reason: report.reason });
  expect(Object.hasOwn(receipt, "reviewReason")).toBe(false);
  await expect(readCompanyAccess(env, owner, org.id)).resolves.toMatchObject({ status: "suspended" });
  await expect(startThread(env, access, firstMessage(another.id))).rejects.toMatchObject({ status: 403 });
  const historyCount = await env.DB.prepare("SELECT count(*) AS total FROM organization_review WHERE org_id = ? AND status = 'suspended'")
    .bind(org.id).first("total");
  expect(historyCount).toBe(1);
});

it("revierte el hilo y el mensaje cuando falla la inserción de su aviso", async () => {
  const [{ access, participant }, { profile }] = await Promise.all([company(), professional()]);
  await env.DB.prepare(`CREATE TRIGGER fail_contact_mail BEFORE INSERT ON mail_outbox
    WHEN new.event_key LIKE 'contact-message:%'
    BEGIN SELECT RAISE(ABORT, 'test outbox failure'); END`).run();
  const input = firstMessage(profile.id);
  try {
    await expect(startThread(env, access, input)).rejects.toThrow("test outbox failure");
    expect(await listThreads(env, participant)).toEqual([]);
  } finally {
    await env.DB.prepare("DROP TRIGGER fail_contact_mail").run();
  }
  await expect(startThread(env, access, input)).resolves.toMatchObject({ profileId: profile.id });
});


it("cancela los avisos pendientes de la empresa cuando el profesional reporta el hilo", async () => {
  const [{ access }, { profile, participant }] = await Promise.all([company(), professional()]);
  const thread = await startThread(env, access, firstMessage(profile.id));
  const { messages } = await readThread(env, participant, thread.id);
  await reportThread(env, participant, thread.id, { reason: "Solicito revisión de la conversación." });
  const notice = await env.DB.prepare("SELECT status, failure_code, ciphertext FROM mail_outbox WHERE event_key=?")
    .bind(`contact-message:${messages[0].id}`).first();
  expect(notice).toEqual({ status: "failed", failure_code: "contact_closed", ciphertext: null });
});


it("evita reclamar de nuevo los avisos de un hilo cerrado tras un envío incierto", async () => {
  for (const outboxState of ["pending", "sending"]) {
    const [{ access }, { profile, participant }] = await Promise.all([company(), professional()]);
    const thread = await startThread(env, access, firstMessage(profile.id));
    const { messages } = await readThread(env, participant, thread.id);
    const key = `contact-message:${messages[0].id}`;
    await env.DB.prepare("UPDATE mail_outbox SET status=?, claim_token=?, delivery_uncertain=? WHERE event_key=?")
      .bind(outboxState, outboxState === "sending" ? "claimed" : null, Number(outboxState === "pending"), key).run();
    await closeThread(env, participant, thread.id);
    const notice = await env.DB.prepare("SELECT status, failure_code, delivery_uncertain, claim_token FROM mail_outbox WHERE event_key=?").bind(key).first();
    expect(notice).toEqual({ status: "failed", failure_code: "delivery_uncertain", delivery_uncertain: 1, claim_token: null });
  }
});
