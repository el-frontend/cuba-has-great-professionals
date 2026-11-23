import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { hashPassword } from "better-auth/crypto";
import { beforeAll, expect, it } from "vitest";
import auth from "../../migrations/0001_auth.sql?raw";
import platform from "../../migrations/0002_platform.sql?raw";
import operations from "../../migrations/0003_operations.sql?raw";
import directory from "../../migrations/0010_directory.sql?raw";
import companies from "../../migrations/0030_companies.sql?raw";
import vacancies from "../../migrations/0031_vacancies.sql?raw";
import type { Actor } from "../../workers/auth/actor";
import { createAuth } from "../../workers/auth/auth";
import { createOrganization, reviewOrganization } from "../../workers/modules/companies/organizations";
import { vacancyRoutes } from "../../workers/modules/companies/vacancies-http";
import {
  createVacancy,
  listVacancies,
  readActiveVacancy,
  updateVacancy,
  type Vacancy,
} from "../../workers/modules/companies/vacancies";
import { account } from "../profiles/fixture";

beforeAll(async () => {
  for (const migration of [auth, platform, operations, directory, companies, vacancies]) {
    await env.DB.batch(
      migration.split(";").map((sql) => sql.trim()).filter(Boolean).map((sql) => env.DB.prepare(sql)),
    );
  }
});

const complete = {
  title: "Ingeniera de datos",
  level: "senior",
  responsibilities: "Diseñar y mantener los pipelines de datos.",
  required: ["SQL", "Python"],
  preferred: ["dbt", "Terraform"],
  language: "en",
  overlapHours: 4.5,
  budgetMinMinor: 300_000,
  budgetMaxMinor: 450_000,
  currency: "USD",
  modality: "visa_sponsorship",
};

async function verifiedCompany() {
  const owner = await account();
  const operator = await account(true);
  const domain = owner.email.replace("@example.test", ".example.test");
  const org = await createOrganization(env, owner, {
    name: "Empresa de prueba",
    domain,
    countryCode: "CA",
    contactEmail: "contacto@" + domain,
    modalities: [],
  });
  const verified = await reviewOrganization(env, operator, org.id, {
    status: "verified", reason: "Dominio confirmado", revision: org.revision,
  });
  return { owner, operator, org: verified };
}

async function signIn(actor: Actor) {
  const password = "Clave-local-de-prueba";
  await env.DB.prepare(
    "INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,0,0)",
  ).bind(crypto.randomUUID(), actor.userId, actor.userId, await hashPassword(password)).run();
  const response = await createAuth(env, createExecutionContext()).handler(
    new Request(env.APP_ORIGIN + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.APP_ORIGIN },
      body: JSON.stringify({ email: actor.email, password }),
    }),
  );
  expect(response.status).toBe(200);
  return {
    Cookie: response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; "),
    Origin: env.APP_ORIGIN,
    "Content-Type": "application/json",
  };
}

async function vacancyEvents(vacancyId: string) {
  const { results } = await env.DB.prepare(`
    SELECT actor_id AS actorId, action, at
    FROM audit_event WHERE entity_type = 'vacancy' AND entity_id = ?
    ORDER BY rowid
  `).bind(vacancyId).all<{ actorId: string; action: string; at: string }>();
  return results;
}

it("audita la creación, edición y cambios de estado con su actor y fecha", async () => {
  const { owner, org } = await verifiedCompany();
  const draft = await createVacancy(env, owner, org.id, complete);
  const active = await updateVacancy(env, owner, org.id, draft.id, {
    revision: draft.revision, status: "active", visaDestination: "CA",
  });
  const edited = await updateVacancy(env, owner, org.id, draft.id, {
    revision: active.revision, title: "Ingeniera de datos sénior",
  });
  await updateVacancy(env, owner, org.id, draft.id, { revision: edited.revision, status: "draft" });
  const events = await vacancyEvents(draft.id);
  expect(events.map(({ action }) => action)).toEqual([
    "vacancy.created.draft",
    "vacancy.activated",
    "vacancy.updated.active",
    "vacancy.returned_to_draft",
  ]);
  for (const { actorId, at } of events) {
    expect(actorId).toBe(owner.userId);
    expect(new Date(at).toISOString()).toBe(at);
  }
  expect(JSON.stringify(events)).not.toContain(complete.title);
});

it("señala el destino faltante al activar patrocinio y conserva la revisión del borrador", async () => {
  const { owner, org } = await verifiedCompany();
  const headers = await signIn(owner);
  const path = "/empresas/" + org.id + "/vacantes";
  const created = await vacancyRoutes.request(
    path, { method: "POST", headers, body: JSON.stringify(complete) }, env,
  );
  expect(created.status).toBe(201);
  expect(created.headers.get("Cache-Control")).toBe("private, no-store");
  const { vacancy } = await created.json<{ vacancy: Vacancy }>();
  expect(vacancy).toMatchObject({ status: "draft", visaDestination: null });
  const activation = await vacancyRoutes.request(
    path + "/" + vacancy.id,
    { method: "PATCH", headers, body: JSON.stringify({ revision: vacancy.revision, status: "active" }) },
    env,
  );
  expect(activation.status).toBe(400);
  expect(activation.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await activation.json()).toMatchObject({ error: { field: "visaDestination" } });
  const listed = await vacancyRoutes.request(path, { headers }, env);
  expect(listed.status).toBe(200);
  expect(listed.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await listed.json()).toEqual({ items: [vacancy] });
  expect((await vacancyEvents(vacancy.id)).map(({ action }) => action)).toEqual(["vacancy.created.draft"]);
});

it("devuelve todos los campos de una vacante activa de la organización y entrega una copia fresca", async () => {
  const { owner, org } = await verifiedCompany();
  const other = await verifiedCompany();
  const draft = await createVacancy(env, owner, org.id, complete);
  expect(await readActiveVacancy(env, org.id, draft.id)).toBeNull();
  const active = await updateVacancy(env, owner, org.id, draft.id, {
    revision: draft.revision, status: "active", visaDestination: " ca ",
  });
  expect(active.revision).toBe(draft.revision + 1);
  expect(await readActiveVacancy(env, other.org.id, active.id)).toBeNull();
  const snapshot = await readActiveVacancy(env, org.id, active.id);
  expect(snapshot).toEqual({ id: active.id, ...complete, visaDestination: "CA" });
  await updateVacancy(env, owner, org.id, active.id, {
    revision: active.revision, required: ["Python", "Rust"],
  });
  expect(snapshot?.required).toEqual(["SQL", "Python"]);
  expect((await readActiveVacancy(env, org.id, active.id))?.required).toEqual(["Python", "Rust"]);
});

it("rechaza presupuestos invertidos y conserva únicamente la revisión ganadora", async () => {
  const { owner, org } = await verifiedCompany();
  await expect(createVacancy(env, owner, org.id, {
    ...complete, budgetMinMinor: 1000, budgetMaxMinor: 500,
  })).rejects.toMatchObject({ status: 400, field: "budgetMaxMinor" });
  expect(await listVacancies(env, owner, org.id)).toEqual([]);

  const vacancy = await createVacancy(env, owner, org.id, complete);
  const path = "/empresas/" + org.id + "/vacantes/" + vacancy.id;
  const headers = await signIn(owner);
  const update = (title: string) => vacancyRoutes.request(path, {
    method: "PATCH", headers, body: JSON.stringify({ revision: vacancy.revision, title }),
  }, env);
  const results = await Promise.all([update("Primera"), update("Segunda")]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  const saved = await results.find((result) => result.ok)?.json<{ vacancy: Vacancy }>();
  expect(saved?.vacancy.revision).toBe(vacancy.revision + 1);
  expect(await listVacancies(env, owner, org.id)).toEqual([saved?.vacancy]);
  expect((await vacancyEvents(vacancy.id)).map(({ action }) => action)).toEqual([
    "vacancy.created.draft", "vacancy.updated.draft",
  ]);
});

it("rechaza mutaciones ajenas y de empresas suspendidas", async () => {
  const { owner, operator, org } = await verifiedCompany();
  const other = await verifiedCompany();
  const draft = await createVacancy(env, owner, org.id, complete);
  const headers = await signIn(other.owner);
  const path = "/empresas/" + org.id + "/vacantes";
  const responses = await Promise.all([
    vacancyRoutes.request(path, { headers }, env),
    vacancyRoutes.request(path, { method: "POST", headers, body: JSON.stringify(complete) }, env),
    vacancyRoutes.request(path + "/" + draft.id, {
      method: "PATCH", headers, body: JSON.stringify({ revision: draft.revision, title: "Otro título" }),
    }, env),
  ]);
  for (const response of responses) {
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).not.toContain(complete.title);
  }
  await expect(updateVacancy(env, other.owner, other.org.id, draft.id, {
    revision: draft.revision, title: "Otro título",
  })).rejects.toMatchObject({ status: 404 });
  await reviewOrganization(env, operator, org.id, {
    status: "suspended", reason: "Verificación retirada", revision: org.revision,
  });
  await expect(updateVacancy(env, owner, org.id, draft.id, {
    revision: draft.revision, title: "Otro título",
  })).rejects.toMatchObject({ status: 403 });
  expect((await vacancyEvents(draft.id)).map(({ action }) => action)).toEqual(["vacancy.created.draft"]);
});

it("vuelve a comprobar la membresía del reclutador en la escritura", async () => {
  const { owner, org } = await verifiedCompany();
  const recruiter = await account();
  await env.DB.prepare(`
    INSERT INTO organization_member (org_id, user_id, role, created_at)
    VALUES (?, ?, 'recruiter', ?)
  `).bind(org.id, recruiter.userId, new Date().toISOString()).run();
  const draft = await createVacancy(env, recruiter, org.id, complete);
  const db = new Proxy(env.DB, {
    get(database, key) {
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          await database.prepare("DELETE FROM organization_member WHERE org_id = ? AND user_id = ?")
            .bind(org.id, recruiter.userId).run();
          return database.batch(statements);
        };
      }
      if (key === "prepare") return database.prepare.bind(database);
      return Reflect.get(database, key);
    },
  });
  await expect(updateVacancy({ ...env, DB: db }, recruiter, org.id, draft.id, {
    revision: draft.revision, title: "Cambio del reclutador",
  })).rejects.toMatchObject({ status: 404 });
  expect(await listVacancies(env, owner, org.id)).toEqual([draft]);
  expect(await vacancyEvents(draft.id)).toMatchObject([{ actorId: recruiter.userId, action: "vacancy.created.draft" }]);
});

it("exige moneda, presupuesto y solapamiento válidos para una vacante activa", async () => {
  const { owner, org } = await verifiedCompany();
  const remote = { ...complete, modality: "remote_cuba", status: "active" };
  for (const [field, value] of [
    ["currency", null],
    ["currency", "ZZZ"],
    ["budgetMinMinor", null],
    ["budgetMaxMinor", 500.5],
    ["overlapHours", -1],
    ["overlapHours", 25],
  ] as const) {
    await expect(createVacancy(env, owner, org.id, { ...remote, [field]: value })).rejects.toMatchObject({
      status: 400, field,
    });
  }
  const active = await createVacancy(env, owner, org.id, {
    ...remote, currency: " eur ", overlapHours: 0,
  });
  expect(await readActiveVacancy(env, org.id, active.id)).toMatchObject({
    currency: "EUR", overlapHours: 0, modality: "remote_cuba", visaDestination: null,
  });
  expect((await vacancyEvents(active.id)).map(({ action }) => action)).toEqual(["vacancy.created.active"]);
});
