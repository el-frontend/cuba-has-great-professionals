import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { hashPassword } from "better-auth/crypto";
import { Hono } from "hono";
import { beforeAll, expect, it } from "vitest";
import auth from "../../migrations/0001_auth.sql?raw";
import platform from "../../migrations/0002_platform.sql?raw";
import operations from "../../migrations/0003_operations.sql?raw";
import directory from "../../migrations/0010_directory.sql?raw";
import contributions from "../../migrations/0011_directory_contributions.sql?raw";
import profiles from "../../migrations/0020_profiles.sql?raw";
import documents from "../../migrations/0021_profile_documents.sql?raw";
import privacy from "../../migrations/0022_profile_privacy.sql?raw";
import portfolios from "../../migrations/0023_public_portfolios.sql?raw";
import portfolioReviews from "../../migrations/0046_portfolio_review.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import saved from "../../migrations/0032_saved_profiles.sql?raw";
import contact from "../../migrations/0033_contact.sql?raw";
import cases from "../../migrations/0040_evaluation_cases.sql?raw";
import invitations from "../../migrations/0041_evaluation_invitations.sql?raw";
import invitationUsage from "../../migrations/0049_evaluation_invitation_usage.sql?raw";
import { createAuth } from "../../workers/auth/auth";
import { evaluationCaseRoutes } from "../../workers/modules/evaluations/cases-http";
import { createCase } from "../../workers/modules/evaluations/cases";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations";
import { createVacancy, updateVacancy } from "../../workers/modules/companies/vacancies";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles";
import { account, minimum } from "../profiles/fixture";

const api = new Hono<{ Bindings: Env }>().basePath("/api").route("/", evaluationCaseRoutes);

beforeAll(async () => {
  const migrations = [auth, platform, operations, directory, contributions, profiles, documents, privacy, portfolios, portfolioReviews,
    companies, vacancies, saved, contact, cases, invitations, invitationUsage];
  for (const migration of migrations) {
    const statements = migration.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/gi) ?? [];
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement.trim())));
  }
});

const fields = {
  status: "active",
  title: "Ingeniera de datos",
  level: "senior",
  responsibilities: "Diseñar y mantener los pipelines.",
  required: ["SQL"],
  preferred: ["dbt"],
  language: "en",
  overlapHours: 4.5,
  budgetMinMinor: 300_000,
  budgetMaxMinor: 450_000,
  currency: "USD",
  modality: "remote_cuba",
};

async function company(verified = true) {
  const owner = await account();
  const operator = await account(true);
  const domain = owner.email.replace("@example.test", ".example.test");
  const created = await createOrganization(env, owner, {
    name: "Empresa de prueba", domain, countryCode: "CA", contactEmail: "contacto@" + domain, modalities: [],
  });
  const org = verified
    ? await reviewOrganization(env, operator, created.id, {
        status: "verified", reason: "Dominio confirmado", revision: created.revision,
      })
    : created;
  return { owner, operator, org };
}

let loginIp = 0;

async function signIn(actor: Awaited<ReturnType<typeof account>>) {
  const password = "Clave-local-de-prueba";
  await env.DB.prepare(
    "INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,0,0)",
  ).bind(crypto.randomUUID(), actor.userId, actor.userId, await hashPassword(password)).run();
  const response = await createAuth(env, createExecutionContext()).handler(
    new Request(env.APP_ORIGIN + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.APP_ORIGIN, "CF-Connecting-IP": "192.0.2." + ++loginIp },
      body: JSON.stringify({ email: actor.email, password }),
    }),
  );
  expect(response.status).toBe(200);
  return response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
}

async function request(path: string, cookie: string, body?: unknown, key = crypto.randomUUID()) {
  return api.request("/api" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Cookie: cookie,
      Origin: env.APP_ORIGIN,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, env);
}

async function setup() {
  const { owner, operator, org } = await company();
  const vacancy = await createVacancy(env, owner, org.id, fields);
  const cookie = await signIn(owner);
  const path = "/empresas/" + org.id + "/evaluaciones";
  const input = {
    vacancyId: vacancy.id,
    questions: ["¿Cómo revisa un pipeline?"],
    candidate: { origin: "external", email: `${crypto.randomUUID()}@externa.test`, name: "Ana Cabrera", referenceUrl: "https://example.test/cv" },
  };
  return { owner, operator, org, vacancy, cookie, path, input };
}

type Receipt = { caseId: string; version: number; commandId: string };

async function create(fixture: Awaited<ReturnType<typeof setup>>) {
  const result = await request(fixture.path, fixture.cookie, fixture.input);
  expect(result.status, await result.clone().text()).toBe(201);
  expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  return result.json<Receipt>();
}

it("rechaza una empresa sin verificar o una vacante ajena", async () => {
  const fixture = await setup();
  const pending = await company(false);
  const other = await company();
  const vacancy = await createVacancy(env, other.owner, other.org.id, fields);
  const denied = await request("/empresas/" + pending.org.id + "/evaluaciones", await signIn(pending.owner), fixture.input);
  expect(denied.status).toBe(403);
  const missing = await request(fixture.path, fixture.cookie, { ...fixture.input, vacancyId: vacancy.id });
  expect(missing.status).toBe(404);
});

it("devuelve un error de validación ante una referencia externa malformada", async () => {
  const fixture = await setup();
  const response = await request(fixture.path, fixture.cookie, {
    ...fixture.input, candidate: { ...fixture.input.candidate, referenceUrl: "abc" },
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: "invalid_input" } });
});

it("requiere un perfil visible con permiso de contacto", async () => {
  const fixture = await setup();
  const candidate = await account();
  const profile = await saveOwnProfile(env, candidate.userId, 0, { ...minimum, contactAllowed: false });
  const input = { ...fixture.input, candidate: { origin: "profile", profileId: profile.id } };
  expect((await request(fixture.path, fixture.cookie, input)).status).toBe(404);
  await saveOwnProfile(env, candidate.userId, profile.revision, { ...minimum, expectedProfileId: profile.id });
  const response = await request(fixture.path, fixture.cookie, input);
  expect(response.status, await response.clone().text()).toBe(201);
  const { caseId } = await response.json<Receipt>();
  const ownCase = await request("/evaluaciones/" + caseId + "/candidato", await signIn(candidate));
  expect(ownCase.status).toBe(200);
  const candidateView = await ownCase.json();
  expect(candidateView).toMatchObject({ id: caseId, participation: "invited" });
  expect(JSON.stringify(candidateView)).not.toContain("budgetMaxMinor");
  expect((await request("/evaluaciones/" + caseId + "/candidato", fixture.cookie)).status).toBe(404);
});

it("congela la vacante y los identificadores de criterios", async () => {
  const fixture = await setup();
  const { caseId } = await create(fixture);
  const read = async () => {
    const result = await request(fixture.path + "/" + caseId, fixture.cookie);
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    return result.json();
  };
  const original = await read();
  expect(original).toMatchObject({
    vacancy: { title: "Ingeniera de datos", required: ["SQL"] },
    criteria: [
      { id: expect.any(String), kind: "required", text: "SQL" },
      { id: expect.any(String), kind: "preferred", text: "dbt" },
      { id: expect.any(String), kind: "question", text: "¿Cómo revisa un pipeline?" },
    ],
  });
  await updateVacancy(env, fixture.owner, fixture.org.id, fixture.vacancy.id, {
    revision: fixture.vacancy.revision, title: "Ingeniera de software", required: ["TypeScript"],
  });
  expect(await read()).toEqual(original);
  expect(JSON.stringify(original)).not.toContain(fixture.input.candidate.email);
  const other = await company();
  const wrongOrg = await request("/empresas/" + other.org.id + "/evaluaciones/" + caseId, await signIn(other.owner));
  expect(wrongOrg.status).toBe(404);
});

it("devuelve el mismo recibo e invitación para una creación repetida", async () => {
  const fixture = await setup();
  const key = crypto.randomUUID();
  const input = fixture.input;
  const results = await Promise.all([
    request(fixture.path, fixture.cookie, input, key),
    request(fixture.path, fixture.cookie, { ...input, questions: ["  ¿Cómo revisa un pipeline? "] }, key),
  ]);
  expect(results.map((response) => response.status)).toEqual([201, 201]);
  const [first, replay] = await Promise.all(results.map((response) => response.json<Receipt>()));
  expect(first).toEqual(replay);
  const changed = await request(fixture.path, fixture.cookie, { ...input, questions: ["Otra pregunta"] }, key);
  expect(changed.status).toBe(409);
  const cases = await (await request(fixture.path, fixture.cookie)).json<{ items: unknown[] }>();
  expect(cases.items).toHaveLength(1);
  const audits = await env.DB.prepare("SELECT count(*) AS count FROM audit_event WHERE entity_id = ?")
    .bind(first.caseId).first<number>("count");
  expect(audits).toBe(1);
  const tokenCount = await env.DB.prepare("SELECT count(*) AS count FROM evaluation_invitation_tokens WHERE case_id = ?")
    .bind(first.caseId).first<number>("count");
  expect(tokenCount).toBe(1);
  const mail = await env.DB.prepare("SELECT count(*) AS count FROM mail_outbox WHERE event_key = ?")
    .bind("evaluation-invite:" + first.caseId + ":initial").first<number>("count");
  expect(mail).toBe(1);
});

it("limita invitaciones por destinatario dentro de cada empresa y preserva los reintentos", async () => {
  const fixture = await setup();
  const keys = Array.from({ length: 4 }, () => crypto.randomUUID());
  const responses = await Promise.all(keys.map((key, index) => request(fixture.path, fixture.cookie, {
    ...fixture.input,
    candidate: { ...fixture.input.candidate, email: index % 2 ? fixture.input.candidate.email.toUpperCase() : fixture.input.candidate.email },
  }, key)));
  expect(responses.map((response) => response.status).sort()).toEqual([201, 201, 201, 429]);
  const success = responses.findIndex((response) => response.ok);
  const replay = await request(fixture.path, fixture.cookie, fixture.input, keys[success]);
  expect(await replay.json()).toEqual(await responses[success].json());

  const other = await setup();
  expect((await request(other.path, other.cookie, { ...other.input, candidate: fixture.input.candidate })).status).toBe(201);
});

it("limita la creación concurrente por empresa y recupera el cupo al vencer el plazo", async () => {
  const fixture = await setup();
  const send = (email: string) => request(fixture.path, fixture.cookie, {
    ...fixture.input, candidate: { ...fixture.input.candidate, email },
  });
  const responses = await Promise.all(Array.from({ length: 11 }, (_, index) => send(`candidato-${index}@example.test`)));
  expect(responses.filter((response) => response.status === 201)).toHaveLength(10);
  const limited = responses.find((response) => !response.ok)!;
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ error: { code: "evaluation_invitation_limit" } });
  expect(await env.DB.prepare(`
    SELECT COUNT(*) AS count FROM evaluation_case c JOIN mail_outbox m ON m.event_key = 'evaluation-invite:' || c.id || ':initial'
    WHERE c.org_id = ?
  `).bind(fixture.org.id).first("count")).toBe(10);

  await env.DB.prepare("UPDATE evaluation_invitation_usage SET created_at = ? WHERE org_id = ?")
    .bind(new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), fixture.org.id).run();
  expect((await send("candidato-nuevo@example.test")).status).toBe(201);
});

it("asigna el caso a un solo operador cuando dos intentan reclamarlo", async () => {
  const fixture = await setup();
  const receipt = await create(fixture);
  const second = await account(true);
  const cookies = await Promise.all([signIn(fixture.operator), signIn(second)]);
  const root = "/operaciones/evaluaciones";
  const path = root + "/" + receipt.caseId;
  const queue = await (await request(root, cookies[0])).json<{ items: unknown[] }>();
  const queued = queue.items.find((item) => (item as { id: string }).id === receipt.caseId);
  expect(queued).toMatchObject({ id: receipt.caseId, version: 1, assigned: false });
  expect(JSON.stringify(queued)).not.toContain("Ana Cabrera");
  expect((await request(path, cookies[0])).status).toBe(404);
  const keys = [crypto.randomUUID(), crypto.randomUUID()];
  const results = await Promise.all(cookies.map((cookie, i) =>
    request(path + "/reclamar", cookie, { expectedVersion: receipt.version }, keys[i]),
  ));
  expect(results.map((response) => response.status).sort()).toEqual([200, 409]);
  const winner = results[0].ok ? 0 : 1;
  const assigned = await results[winner].json<Receipt>();
  expect(assigned).toMatchObject({ caseId: receipt.caseId, version: 2 });
  const retry = await request(path + "/reclamar", cookies[winner], { expectedVersion: receipt.version }, keys[winner]);
  expect(await retry.json()).toEqual(assigned);
  expect((await request(path, cookies[winner])).status).toBe(200);
  expect((await request(path, cookies[1 - winner])).status).toBe(404);
});

function beforeBatch(change: () => Promise<unknown>): Env {
  const db = new Proxy(env.DB, {
    get(database, key) {
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          await change();
          return database.batch(statements);
        };
      }
      const member = Reflect.get(database, key);
      return typeof member === "function" ? member.bind(database) : member;
    },
  });
  return { ...env, DB: db };
}

it("revalida el permiso de contacto antes de guardar o encolar la invitación", async () => {
  const fixture = await setup();
  const candidate = await account();
  const profile = await saveOwnProfile(env, candidate.userId, 0, minimum);
  const input = { ...fixture.input, candidate: { origin: "profile", profileId: profile.id } };
  const emailCount = await env.DB.prepare("SELECT count(*) AS count FROM mail_outbox").first<number>("count");
  const stale = beforeBatch(() =>
    env.DB.prepare("UPDATE professional_profile SET contact_allowed = 0 WHERE id = ?").bind(profile.id).run(),
  );
  await expect(createCase(stale, fixture.owner, fixture.org.id, input, crypto.randomUUID()))
    .rejects.toMatchObject({ status: 404 });
  const caseCount = await env.DB.prepare("SELECT count(*) AS count FROM evaluation_case WHERE org_id = ?")
    .bind(fixture.org.id).first<number>("count");
  expect(caseCount).toBe(0);
  expect(await env.DB.prepare("SELECT count(*) AS count FROM mail_outbox").first<number>("count")).toBe(emailCount);
});

it("rechaza la vacante modificada entre la captura de datos y el guardado", async () => {
  const fixture = await setup();
  const stale = beforeBatch(() => updateVacancy(env, fixture.owner, fixture.org.id, fixture.vacancy.id, {
    revision: fixture.vacancy.revision, title: "Ingeniera de software",
  }));
  await expect(createCase(stale, fixture.owner, fixture.org.id, fixture.input, crypto.randomUUID()))
    .rejects.toMatchObject({ status: 409 });
  const caseCount = await env.DB.prepare("SELECT count(*) AS count FROM evaluation_case WHERE org_id = ?")
    .bind(fixture.org.id).first<number>("count");
  expect(caseCount).toBe(0);
});
