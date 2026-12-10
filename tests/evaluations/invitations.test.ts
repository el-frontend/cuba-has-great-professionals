import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import { beforeAll, expect, it } from "vitest";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import cases from "../../migrations/0040_evaluation_cases.sql?raw";
import invitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import { createAuth, type AuthMailMessage } from "../../workers/auth/auth.ts";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations.ts";
import { createVacancy } from "../../workers/modules/companies/vacancies.ts";
import { createCase } from "../../workers/modules/evaluations/cases.ts";
import { evaluationCaseRoutes } from "../../workers/modules/evaluations/cases-http.ts";
import { candidateRoutes, operationInvitationRoutes } from "../../workers/modules/evaluations/candidate-http.ts";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles.ts";
import { account, migrate, minimum } from "../profiles/fixture.ts";

const candidatePath = (caseId: string) => `/api/evaluaciones/${caseId}/candidato`;
const api = new Hono<{ Bindings: Env }>().basePath("/api")
  .route("/", evaluationCaseRoutes).route("/", candidateRoutes).route("/", operationInvitationRoutes);

function request(path: string, method: string, body?: unknown, headers?: HeadersInit) {
  const requestHeaders = new Headers(headers);
  if (body !== undefined) {
    requestHeaders.set("Content-Type", "application/json");
    if (!requestHeaders.has("Origin")) requestHeaders.set("Origin", env.APP_ORIGIN);
  }
  return api.request(path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env);
}

beforeAll(async () => {
  await migrate();
  for (const migration of [directory, companies, vacancies, cases, invitations, invitationUsage]) {
    // Keep trigger bodies together when sending statements to D1.
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql.trim())));
  }
});

const vacancyInput = {
  title: "Ingeniera de datos", status: "active" as const, level: "senior" as const,
  responsibilities: "Mantener los pipelines.", overlapHours: 4, language: "es",
  budgetMinMinor: 100, budgetMaxMinor: 200, currency: "USD", modality: "remote_cuba" as const,
};

async function fixture(candidate?: { origin: "profile"; profileId: string }, email = `${crypto.randomUUID()}@example.test`) {
  const [owner, operator] = await Promise.all([account(), account(true)]);
  const domain = `${owner.userId}.example.test`;
  const org = await createOrganization(env, owner, {
    name: "Empresa de prueba", domain, countryCode: "CA", contactEmail: `contacto@${domain}`,
  });
  await reviewOrganization(env, operator, org.id, { status: "verified", reason: "Confirmado", revision: org.revision });
  const vacancy = await createVacancy(env, owner, org.id, vacancyInput);
  const input = { vacancyId: vacancy.id, questions: ["¿Gestiona pipelines?"], candidate: candidate ?? { origin: "external" as const, email } };
  const key = crypto.randomUUID();
  const [created, retry] = await Promise.all([createCase(env, owner, org.id, input, key), createCase(env, owner, org.id, input, key)]);
  expect(retry).toEqual(created);
  return { ...created, email };
}

function cookies(response: Response) {
  return response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
}

let testIp = 0;
async function accountSession(email = `${crypto.randomUUID()}@example.test`) {
  const messages: AuthMailMessage[] = [];
  const auth = createAuth(env, createExecutionContext(), async (_env, _ctx, mail) => { messages.push(mail); });
  const password = "contraseña-de-prueba-segura";
  const ip = `192.0.2.${++testIp}`;
  const post = (path: string, body: unknown) => auth.handler(new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: env.APP_ORIGIN, "CF-Connecting-IP": ip }, body: JSON.stringify(body),
  }));
  const signup = await post("/sign-up/email", { email, name: "Persona de prueba", password });
  expect(signup.status).toBe(200);
  const { user } = await signup.json<{ user: { id: string } }>();
  expect((await auth.handler(new Request(messages[0].data.url))).status).toBe(302);
  const session = await post("/sign-in/email", { email, password });
  expect(session.status).toBe(200);
  return { userId: user.id, cookie: cookies(session), email };
}

async function sentMail(caseId: string, kind = "evaluation-invite") {
  const { results } = await env.DB.prepare(`
    SELECT id, iv, ciphertext FROM mail_outbox WHERE instr(event_key, ?) = 1 ORDER BY created_at, rowid
  `).bind(`${kind}:${caseId}:`).all<{ id: string; iv: string; ciphertext: string }>();
  const bytes = (encoded: string) => Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", bytes(env.MAIL_ENCRYPTION_KEY), "AES-GCM", false, ["decrypt"]);
  return Promise.all(results.map(async (mail) => {
    const plaintext = await crypto.subtle.decrypt({
      name: "AES-GCM", iv: bytes(mail.iv), additionalData: new TextEncoder().encode(mail.id),
    }, key, bytes(mail.ciphertext));
    const { to, text } = JSON.parse(new TextDecoder().decode(plaintext)) as { to: string[]; text: string };
    const url = new URL(text.match(/https?:\/\/[^\s]+/)?.[0] ?? "");
    return { to, text, url, token: new URLSearchParams(url.hash.slice(1)).get("token") };
  }));
}

const exchange = (caseId: string, token: string | null) => request(`${candidatePath(caseId)}/verificar`, "POST", { token });
const reaccess = (caseId: string, email: string) => request(`${candidatePath(caseId)}/reacceso`, "POST", { email });

function respond(caseId: string, cookie: string, expectedVersion: number, response = "accept", key = crypto.randomUUID()) {
  return request(`${candidatePath(caseId)}/respuesta`, "POST", { expectedVersion, response }, { Cookie: cookie, "Idempotency-Key": key });
}

it("requiere el origen de la aplicación para intercambiar una invitación", async () => {
  const response = await request(`${candidatePath(crypto.randomUUID())}/verificar`, "POST", {
    token: "a".repeat(43),
  }, { Origin: "https://externo.example.test" });
  expect(response.status).toBe(403);
});

it("conserva un correo cifrado por creación y una sola sesión tras dos intercambios simultáneos", async () => {
  const { caseId, email } = await fixture();
  const mail = await sentMail(caseId);
  expect(mail).toHaveLength(1);
  const [{ to, text, url, token }] = mail;
  expect(to).toEqual([email]);
  expect(text).toContain("Empresa de prueba");
  expect(text).toContain("Ingeniera de datos");
  expect(url.pathname).toBe(`/evaluaciones/invitacion/${caseId}`);
  expect(url.search).toBe("");
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  for (const method of ["GET", "HEAD"]) {
    const result = await request(`${candidatePath(caseId)}/verificar?token=${token}`, method);
    expect(result.status).toBe(404);
  }
  const responses = await Promise.all([exchange(caseId, token), exchange(caseId, token)]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 404]);
  const success = responses.find((response) => response.ok)!;
  const cookie = success.headers.get("Set-Cookie");
  expect(cookie).toContain(`Path=${candidatePath(caseId)}`);
  expect(cookie).toContain("Max-Age=86400");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  expect(cookie).toContain("SameSite=Lax");
  expect(await env.DB.prepare("SELECT token_hash FROM evaluation_invitation_tokens WHERE case_id = ?")
    .bind(caseId).first("token_hash")).toMatch(/^[a-f0-9]{64}$/);
  const { results } = await env.DB.prepare("SELECT token_hash FROM evaluation_candidate_sessions WHERE case_id = ?")
    .bind(caseId).all();
  expect(results).toEqual([{ token_hash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
});

it("reenvía tras el vencimiento para la misma persona e invalida el token anterior", async () => {
  const { caseId, email, version } = await fixture();
  const [{ token }] = await sentMail(caseId);
  const operator = await accountSession();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO platform_operator VALUES (?, ?)").bind(operator.userId, new Date().toISOString()),
    env.DB.prepare("UPDATE evaluation_case SET invitation_expires_at = ?, evaluator_user_id = ? WHERE id = ?")
      .bind("2000-01-01T00:00:00.000Z", operator.userId, caseId),
  ]);
  expect((await exchange(caseId, token)).status).toBe(404);
  expect((await reaccess(caseId, email)).status).toBe(202);
  expect(await sentMail(caseId, "evaluation-reaccess")).toEqual([]);
  const headers = { Cookie: operator.cookie, "Idempotency-Key": crypto.randomUUID() };
  const send = () => request(`/api/operaciones/evaluaciones/${caseId}/reenviar`, "POST", { expectedVersion: version }, headers);
  const first = await send();
  expect(first.status).toBe(200);
  expect(await (await send()).json()).toEqual(await first.json());
  const mail = await sentMail(caseId);
  expect(mail).toHaveLength(2);
  expect(mail[1].to).toEqual([email]);
  expect((await exchange(caseId, token)).status).toBe(404);
  expect((await exchange(caseId, mail[1].token)).status).toBe(200);
});

it("recupera un intercambio cuya respuesta se perdió sin ampliar el plazo original", async () => {
  const { caseId, email } = await fixture();
  const [{ token }] = await sentMail(caseId);
  const expiresAt = await env.DB.prepare("SELECT invitation_expires_at FROM evaluation_case WHERE id = ?").bind(caseId).first("invitation_expires_at");
  const lost = await exchange(caseId, token);
  expect(lost.status).toBe(200);
  expect((await exchange(caseId, token)).status).toBe(404);
  const recovery = await reaccess(caseId, email);
  expect(recovery.status).toBe(202);
  expect(await recovery.json()).toEqual({ accepted: true });
  const [mail] = await sentMail(caseId, "evaluation-reaccess");
  const credentialExpiry = await env.DB.prepare("SELECT expires_at FROM evaluation_invitation_tokens WHERE case_id = ? AND consumed_at IS NULL")
    .bind(caseId).first<string>("expires_at");
  expect(Date.parse(credentialExpiry!)).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
  const recovered = await exchange(caseId, mail.token);
  expect(recovered.status).toBe(200);
  expect((await request(candidatePath(caseId), "GET", undefined, { Cookie: cookies(lost) })).status).toBe(404);
  expect(await env.DB.prepare("SELECT invitation_expires_at FROM evaluation_case WHERE id = ?").bind(caseId).first("invitation_expires_at")).toBe(expiresAt);
});

it.each(["invitación", "reacceso"])("permite confirmar primero por %s y revoca el otro enlace al confirmar", async (first) => {
  const { caseId, email } = await fixture();
  const [invitation] = await sentMail(caseId);
  expect((await reaccess(caseId, email)).status).toBe(202);
  const [recovery] = await sentMail(caseId, "evaluation-reaccess");
  const [valid, sibling] = first === "invitación" ? [invitation, recovery] : [recovery, invitation];
  expect((await exchange(caseId, valid.token)).status).toBe(200);
  expect((await exchange(caseId, sibling.token)).status).toBe(404);
});

it("conserva el consentimiento y la identidad al recuperar acceso después del vencimiento", async () => {
  const { caseId, email, version } = await fixture();
  const [{ token }] = await sentMail(caseId);
  const cookie = cookies(await exchange(caseId, token));
  const key = crypto.randomUUID();
  const consent = await respond(caseId, cookie, version, "accept", key);
  expect(consent.status).toBe(200);
  const receipt = await consent.json();
  expect(await (await respond(caseId, cookie, version, "accept", key)).json()).toEqual(receipt);
  expect((await respond(caseId, cookie, version, "decline", key)).status).toBe(409);
  const decision = () => env.DB.prepare("SELECT * FROM evaluation_candidate_decision WHERE case_id = ?").bind(caseId).first();
  const original = await decision();
  expect(original).toMatchObject({ response: "accept", disclosure_version: "2026-11-22" });
  await env.DB.prepare("UPDATE evaluation_case SET invitation_expires_at = ? WHERE id = ?")
    .bind("2000-01-01T00:00:00.000Z", caseId).run();
  expect((await reaccess(caseId, email)).status).toBe(202);
  const [mail] = await sentMail(caseId, "evaluation-reaccess");
  const recovery = await exchange(caseId, mail.token);
  expect(recovery.status).toBe(200);
  expect((await request(candidatePath(caseId), "GET", undefined, { Cookie: cookies(recovery) })).status).toBe(200);
  expect(await decision()).toEqual(original);
  expect(await env.DB.prepare("SELECT candidate_contact_email FROM evaluation_case WHERE id = ?").bind(caseId).first("candidate_contact_email")).toBe(email);
});

it("limita el reacceso y usa la misma respuesta pública para correos y casos desconocidos", async () => {
  const { caseId, email } = await fixture();
  for (const response of await Promise.all([
    reaccess(caseId, "otro@example.test"), reaccess(crypto.randomUUID(), email),
    ...Array.from({ length: 5 }, () => reaccess(caseId, email)),
  ])) {
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
  }
  const mail = await sentMail(caseId, "evaluation-reaccess");
  expect(mail).toHaveLength(3);
  expect(mail.every((message) => message.to[0] === email)).toBe(true);
});

it("limita un token y su cookie al caso que los emitió", async () => {
  const [{ caseId }, { caseId: otherCase, version }] = await Promise.all([fixture(), fixture()]);
  const [{ token }] = await sentMail(caseId);
  expect((await exchange(otherCase, token)).status).toBe(404);
  const cookie = cookies(await exchange(caseId, token));
  expect((await request(candidatePath(otherCase), "GET", undefined, { Cookie: cookie })).status).toBe(404);
  expect((await respond(otherCase, cookie.replace(caseId, otherCase), version)).status).toBe(404);
});

it("solo vincula una cuenta verificada con el mismo correo y revoca el acceso externo", async () => {
  const matching = await accountSession();
  const other = await accountSession();
  const { caseId, version } = await fixture(undefined, matching.email);
  const [{ token }] = await sentMail(caseId);
  const externalCookie = cookies(await exchange(caseId, token));
  const key = crypto.randomUUID();
  const link = (cookie: string) => request(`${candidatePath(caseId)}/vincular`, "POST", { expectedVersion: version }, {
    Cookie: cookie, "Idempotency-Key": key,
  });
  expect((await link(`${externalCookie}; ${other.cookie}`)).status).toBe(404);
  await env.DB.prepare('UPDATE user SET "emailVerified" = 0 WHERE id = ?').bind(matching.userId).run();
  expect((await link(`${externalCookie}; ${matching.cookie}`)).status).toBe(404);
  await env.DB.prepare('UPDATE user SET "emailVerified" = 1 WHERE id = ?').bind(matching.userId).run();
  expect((await link(matching.cookie)).status).toBe(404);
  const linked = await link(`${externalCookie}; ${matching.cookie}`);
  expect(linked.status).toBe(200);
  expect(await (await link(matching.cookie)).json()).toEqual(await linked.json());
  expect((await request(candidatePath(caseId), "GET", undefined, { Cookie: externalCookie })).status).toBe(404);
  expect((await request(candidatePath(caseId), "GET", undefined, { Cookie: matching.cookie })).status).toBe(200);
  expect((await reaccess(caseId, matching.email)).status).toBe(202);
  expect(await sentMail(caseId, "evaluation-reaccess")).toEqual([]);
});

it("permite responder desde la cuenta registrada sin crear una credencial externa", async () => {
  const { userId, cookie } = await accountSession();
  const profile = await saveOwnProfile(env, userId, 0, minimum);
  const { caseId, version } = await fixture({ origin: "profile", profileId: profile.id });
  const [mail] = await sentMail(caseId);
  expect(mail.url.pathname).toBe(`/evaluaciones/${caseId}`);
  expect(mail.token).toBeNull();
  const list = await request("/api/evaluaciones/candidato", "GET", undefined, { Cookie: cookie });
  expect(list.status).toBe(200);
  expect(await list.json()).toMatchObject({ invitations: [expect.objectContaining({ id: caseId })] });
  expect((await respond(caseId, cookie, version, "decline")).status).toBe(200);
});

it("envía el reenvío de un caso externo vinculado a la cuenta sin cambiar su origen", async () => {
  const [matching, operator] = await Promise.all([accountSession(), accountSession()]);
  const { caseId, version } = await fixture(undefined, matching.email);
  const [{ token }] = await sentMail(caseId);
  const externalCookie = cookies(await exchange(caseId, token));
  const linked = await request(`${candidatePath(caseId)}/vincular`, "POST", { expectedVersion: version }, {
    Cookie: `${externalCookie}; ${matching.cookie}`, "Idempotency-Key": crypto.randomUUID(),
  });
  expect(linked.status).toBe(200);
  const { version: linkedVersion } = await linked.json<{ version: number }>();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO platform_operator VALUES (?, ?)").bind(operator.userId, new Date().toISOString()),
    env.DB.prepare("UPDATE evaluation_case SET invitation_expires_at = ?, evaluator_user_id = ? WHERE id = ?")
      .bind("2000-01-01T00:00:00.000Z", operator.userId, caseId),
  ]);
  const reissued = await request(`/api/operaciones/evaluaciones/${caseId}/reenviar`, "POST", { expectedVersion: linkedVersion }, {
    Cookie: operator.cookie, "Idempotency-Key": crypto.randomUUID(),
  });
  expect(reissued.status).toBe(200);
  const [, retryMail] = await sentMail(caseId);
  expect(retryMail.url.pathname).toBe(`/evaluaciones/${caseId}`);
  expect(retryMail.token).toBeNull();
  expect(await env.DB.prepare("SELECT candidate_origin FROM evaluation_case WHERE id = ?").bind(caseId).first("candidate_origin")).toBe("external");
  const { version: reissuedVersion } = await reissued.json<{ version: number }>();
  expect((await respond(caseId, matching.cookie, reissuedVersion)).status).toBe(200);
});

it("revoca los enlaces y la sesión al retirar la participación y permite consultar el cierre por correo", async () => {
  const { caseId, email, version } = await fixture();
  const [{ token }] = await sentMail(caseId);
  const session = await exchange(caseId, token);
  const cookie = cookies(session);
  expect((await respond(caseId, cookie, version)).status).toBe(200);
  expect((await reaccess(caseId, email)).status).toBe(202);
  const [oldRecovery] = await sentMail(caseId, "evaluation-reaccess");
  await env.DB.prepare("UPDATE evaluation_case SET participation = 'withdrawn', updated_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), caseId).run();
  expect((await exchange(caseId, oldRecovery.token)).status).toBe(404);
  expect((await request(candidatePath(caseId), "GET", undefined, { Cookie: cookie })).status).toBe(404);
  expect((await reaccess(caseId, email)).status).toBe(202);
  const [, recovery] = await sentMail(caseId, "evaluation-reaccess");
  const recovered = await exchange(caseId, recovery.token);
  expect(recovered.status).toBe(200);
  const detail = await request(candidatePath(caseId), "GET", undefined, { Cookie: cookies(recovered) });
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ id: caseId, participation: "withdrawn" });
});
