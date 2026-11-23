import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { hashPassword } from "better-auth/crypto";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import directorySql from "../../migrations/0010_directory.sql?raw";
import organizationSql from "../../migrations/0030_companies.sql?raw";
import savedSql from "../../migrations/0032_saved_profiles.sql?raw";
import { createAuth } from "../../workers/auth/auth";
import { readCompanyAccess } from "../../workers/modules/companies/access";
import { createOrganization } from "../../workers/modules/companies/organizations";
import { saveOwnProfile, type ProfileDraftInput } from "../../workers/modules/profiles/profiles";
import { searchRoutes } from "../../workers/modules/search/http";
import { searchCriteriaSchema, type SearchCriteria } from "../../workers/modules/search/criteria";
import {
  listSavedProfiles,
  readCompanyTalent,
  saveProfile,
  searchProfiles,
  unsaveProfile,
} from "../../workers/modules/search/search";
import { account, migrate, minimum } from "../profiles/fixture";

type TestAccount = Awaited<ReturnType<typeof account>>;

function withDatabase(overrides: Partial<D1Database>): Env {
  const DB = new Proxy(env.DB, {
    get(target, property: keyof D1Database) {
      if (property in overrides) return overrides[property];
      return target[property].bind(target);
    },
  });
  return { ...env, DB };
}

function duringQuery(sqlFragment: string, hooks: { before?: () => Promise<void>; after?: () => Promise<void> }): Env {
  return withDatabase({
    prepare(sql) {
      const statement = env.DB.prepare(sql);
      if (!sql.includes(sqlFragment)) return statement;
      return new Proxy(statement, {
        get(target, property: keyof D1PreparedStatement) {
          if (property !== "bind") return target[property].bind(target);
          return (...values: unknown[]) => {
            const bound = target.bind(...values);
            return new Proxy(bound, {
              get(target, property: keyof D1PreparedStatement) {
                if (property !== "all") return target[property].bind(target);
                return async () => {
                  await hooks.before?.();
                  const result = await target.all();
                  await hooks.after?.();
                  return result;
                };
              },
            });
          };
        },
      });
    },
  });
}

beforeAll(async () => {
  await migrate();
  for (const migration of [directorySql, organizationSql, savedSql])
    await env.DB.batch(migration.split(";").map((sql) => sql.trim()).filter(Boolean).map((sql) => env.DB.prepare(sql)));
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM organization"),
    env.DB.prepare("DELETE FROM professional_profile"),
  ]);
});

async function company() {
  const actor = await account();
  const organization = await createOrganization(env, actor, {
    name: "Empresa de prueba",
    domain: "empresa-" + crypto.randomUUID() + ".test",
    countryCode: "ES",
    contactEmail: actor.email,
    modalities: [],
  });
  await env.DB.prepare("UPDATE organization SET status='verified' WHERE id=?").bind(organization.id).run();
  const access = await readCompanyAccess(env, actor, organization.id);
  if (!access) throw new Error("Falta el acceso para la empresa de prueba");
  return { actor, access, id: organization.id };
}

async function professional(input: ProfileDraftInput = {}) {
  const actor = await account();
  const fields: ProfileDraftInput = {
    ...minimum, displayName: "Ána", primaryRole: "Ingeniera Frontend",
    skills: ["React", "CSS"], level: "senior", languages: [{ code: "EN", level: "B2" }],
    timeZone: "America/Havana", modalities: ["remote_cuba"], ...input,
  };
  const profile = await saveOwnProfile(env, actor.userId, 0, fields);
  return { actor, fields, profile };
}

async function session(actor: TestAccount) {
  const password = "Clave-local-de-prueba";
  await env.DB.prepare(
    "INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,0,0)",
  ).bind(crypto.randomUUID(), actor.userId, actor.userId, await hashPassword(password)).run();
  const headers = new Headers({ "Content-Type": "application/json", Origin: env.APP_ORIGIN });
  const response = await createAuth(env, createExecutionContext()).handler(
    new Request(env.APP_ORIGIN + "/api/auth/sign-in/email", {
      method: "POST", headers, body: JSON.stringify({ email: actor.email, password }),
    }),
  );
  expect(response.status).toBe(200);
  headers.set("Cookie", response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; "));
  return headers;
}

const criteria: SearchCriteria = {
  required: [
    { kind: "skill", value: " ReAcT " },
    { kind: "level", value: "senior" },
    { kind: "language", value: "EN" },
  ],
  preferred: [{ kind: "available_by", value: "2026-12-01" }],
};

it("clasifica requisitos desconocidos y excluye contradicciones antes de ordenar y paginar", async () => {
  const { access } = await company();
  const best = await professional({ availableFrom: "2026-11-30" });
  const lateA = await professional({ availableFrom: "2026-12-02" });
  const lateB = await professional({ availableFrom: "2026-12-10" });
  const partial = await professional({ languages: [], availableFrom: "2026-11-30" });
  await professional({ level: "junior", availableFrom: "2026-11-30" });
  await professional({ visibility: "private", availableFrom: "2026-11-30" });

  const first = await searchProfiles(env, access, criteria, { limit: 2 });
  const sortedLate = [lateA.profile.id, lateB.profile.id].sort();
  expect(first.complete.map(({ profile }) => profile.id)).toEqual([best.profile.id, sortedLate[0]]);
  expect(first.partial).toEqual([]);
  expect(first.complete[1].evidence).toContainEqual({
    kind: "available_by", value: "2026-12-01", required: false, status: "mismatch",
  });

  const second = await searchProfiles(env, access, criteria, { cursor: first.nextCursor!, limit: 2 });
  expect(second.complete.map(({ profile }) => profile.id)).toEqual([sortedLate[1]]);
  expect(second.partial.map(({ profile }) => profile.id)).toEqual([partial.profile.id]);
  expect(second.partial[0].evidence).toContainEqual({
    kind: "language", value: "en", required: true, status: "unknown",
  });
  expect(second.nextCursor).toBeNull();

  await expect(searchProfiles(env, access, criteria, { cursor: first.nextCursor!, limit: 3 }))
    .rejects.toMatchObject({ status: 400 });
  const cursor = first.nextCursor!;
  const tampered = (cursor[0] === "A" ? "B" : "A") + cursor.slice(1);
  await expect(searchProfiles(env, access, criteria, { cursor: tampered, limit: 2 }))
    .rejects.toMatchObject({ status: 400 });
  await expect(searchProfiles(env, access, { ...criteria, preferred: [] }, { cursor: first.nextCursor!, limit: 2 }))
    .rejects.toMatchObject({ status: 400 });
  const other = await company();
  await expect(searchProfiles(env, other.access, criteria, { cursor: first.nextCursor!, limit: 2 }))
    .rejects.toMatchObject({ status: 400 });
});

it("explica exclusión explícita de modalidad y diferencia de zona sin inferir habilidades ni idiomas", async () => {
  const { access } = await company();
  const { profile } = await professional();
  const search = await searchProfiles(env, access, {
    required: [{ kind: "role", value: "INGENIERA FRONTEND" }],
    preferred: [
      { kind: "skill", value: "Rust" },
      { kind: "language", value: "fr" },
      { kind: "time_zone", value: "America/Bogota" },
      { kind: "modality", value: "visa_sponsorship" },
    ],
  }, {});
  expect(search.complete.map((entry) => entry.profile.id)).toEqual([profile.id]);
  expect(search.complete[0].evidence.map(({ status }) => status)).toEqual([
    "match", "unknown", "unknown", "mismatch", "mismatch",
  ]);
});

it("equipara alias IANA guardados y consultados al filtrar y puntuar por zona horaria", async () => {
  const { access } = await company();
  const alias = await professional({ timeZone: "cUbA" });
  const primary = await professional({ timeZone: "America/Havana" });
  const different = await professional({ timeZone: "America/New_York" });
  const missing = await professional({ timeZone: null });
  for (const value of ["Cuba", "America/Havana"]) {
    const results = await searchProfiles(env, access, { required: [{ kind: "time_zone", value }], preferred: [] });
    expect(results.complete.map(({ profile }) => profile.id)).toEqual([alias.profile.id, primary.profile.id].sort());
    expect(results.partial.map(({ profile }) => profile.id)).toEqual([missing.profile.id]);
    expect(results.complete.map(({ evidence }) => evidence[0].status)).toEqual(["match", "match"]);
  }

  const results = await searchProfiles(env, access, {
    required: [], preferred: [{ kind: "time_zone", value: "Cuba" }],
  });
  expect(results.complete.map(({ profile }) => profile.id)).toEqual([
    ...[alias.profile.id, primary.profile.id].sort(), ...[different.profile.id, missing.profile.id].sort(),
  ]);
  expect(results.complete.find(({ profile }) => profile.id === different.profile.id)?.evidence[0].status)
    .toBe("mismatch");

  const first = await searchProfiles(env, access, {
    required: [{ kind: "time_zone", value: "Cuba" }], preferred: [],
  }, { limit: 1 });
  const second = await searchProfiles(env, access, {
    required: [{ kind: "time_zone", value: "America/Havana" }], preferred: [],
  }, { cursor: first.nextCursor!, limit: 1 });
  expect([...first.complete, ...second.complete].map(({ profile }) => profile.id))
    .toEqual([alias.profile.id, primary.profile.id].sort());
});

it("conserva el avance de una página revocada durante la lectura sin revelar el identificador oculto", async () => {
  const { access } = await company();
  const winner = await professional({ availableFrom: "2026-11-30" });
  const following = await professional({ availableFrom: "2026-12-05" });
  const losingVisibility = duringQuery("FROM ranked r", {
    async after() {
      await saveOwnProfile(env, winner.actor.userId, winner.profile.revision, {
        ...winner.fields, expectedProfileId: winner.profile.id, visibility: "paused",
      });
    },
  });
  const first = await searchProfiles(losingVisibility, access, criteria, { limit: 1 });
  expect(first).toMatchObject({ complete: [], partial: [], nextCursor: expect.any(String) });
  for (const part of first.nextCursor!.split(".")) {
    expect(atob(part.replaceAll("-", "+").replaceAll("_", "/"))).not.toContain(winner.profile.id);
  }
  const second = await searchProfiles(env, access, criteria, { limit: 1, cursor: first.nextCursor! });
  expect(second.complete.map(({ profile }) => profile.id)).toEqual([following.profile.id]);
  expect(second.nextCursor).toBeNull();
});

it("vuelve a comprobar consentimiento después de cifrar el cursor de búsqueda", async () => {
  const { access } = await company();
  const winner = await professional({ availableFrom: "2026-11-30" });
  const following = await professional({ availableFrom: "2026-12-05" });
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const revokeDuringCursor = vi.spyOn(crypto.subtle, "encrypt").mockImplementation(async (...args) => {
    const encrypted = await encrypt(...args);
    await saveOwnProfile(env, winner.actor.userId, winner.profile.revision, {
      ...winner.fields, expectedProfileId: winner.profile.id, visibility: "paused",
    });
    return encrypted;
  });
  let page;
  try {
    page = await searchProfiles(env, access, criteria, { limit: 1 });
  } finally {
    revokeDuringCursor.mockRestore();
  }
  expect(page).toMatchObject({ complete: [], partial: [], nextCursor: expect.any(String) });
  const next = await searchProfiles(env, access, criteria, { limit: 1, cursor: page.nextCursor! });
  expect(next.complete.map(({ profile }) => profile.id)).toEqual([following.profile.id]);
});

it("rechaza la ficha si la empresa está suspendida cuando se toman los datos del perfil", async () => {
  const { access, id } = await company();
  const { profile } = await professional();
  const setStatus = async (status: "verified" | "suspended") => {
    await env.DB.prepare("UPDATE organization SET status=? WHERE id=?").bind(status, id).run();
  };
  const interruptedAccess = duringQuery("FROM profile_evidence e", {
    before: () => setStatus("suspended"),
    after: () => setStatus("verified"),
  });
  await expect(readCompanyTalent(interruptedAccess, access, profile.id)).rejects.toMatchObject({ status: 403 });
  expect(await readCompanyTalent(env, access, profile.id)).toMatchObject({ profile: { id: profile.id } });
});

it("omite un guardado retirado durante la preparación de la página y permite continuar", async () => {
  const { access } = await company();
  const a = await professional();
  const b = await professional();
  const [firstId, secondId] = [a.profile.id, b.profile.id].sort();
  await saveProfile(env, access, firstId);
  await saveProfile(env, access, secondId);
  const withoutFirst = duringQuery("ORDER BY s.profile_id LIMIT", {
    after: () => unsaveProfile(env, access, firstId),
  });
  const first = await listSavedProfiles(withoutFirst, access, { limit: 1 });
  expect(first).toMatchObject({ items: [], nextCursor: expect.any(String) });
  const second = await listSavedProfiles(env, access, { cursor: first.nextCursor!, limit: 1 });
  expect(second).toMatchObject({ items: [{ profile: { id: secondId }, saved: true }], nextCursor: null });
});

it("usa texto visible y proyectos compartidos para buscar por varios términos", async () => {
  const { access } = await company();
  const project = {
    id: crypto.randomUUID(), name: "Brújula", url: "https://example.test/proyecto",
    contribution: "Construí el mapa", technologies: ["MapLibre"], outcome: "Ruta lista",
  };
  const shared = await professional({ displayName: "ÁNA", projects: [project], shareProjects: true });
  const hidden = await professional({ projects: [project], shareProjects: false });
  const base = { required: [], preferred: [] };
  const ids = async (q: string) => (await searchProfiles(env, access, { ...base, q }, {}))
    .complete.map(({ profile }) => profile.id).sort();
  expect(await ids("  Ana   react  ")).toEqual([shared.profile.id, hidden.profile.id].sort());
  expect(await ids("brujula  MapLibre ruta")).toEqual([shared.profile.id]);
  expect(await ids("example.test")).toEqual([]);
});

it("guarda de forma idempotente y retira datos al pausar, archivar o retirar un perfil", async () => {
  const { access } = await company();
  const other = await company();
  const { actor, fields, profile } = await professional();
  const archived = await professional();
  await Promise.all([saveProfile(env, access, profile.id), saveProfile(env, access, profile.id)]);
  await saveProfile(env, access, archived.profile.id);

  expect(await readCompanyTalent(env, access, profile.id)).toMatchObject({ profile: { id: profile.id }, saved: true });
  expect(await readCompanyTalent(env, other.access, profile.id)).toMatchObject({ saved: false });
  expect(await listSavedProfiles(env, other.access)).toMatchObject({ items: [] });
  const first = await listSavedProfiles(env, access, { limit: 1 });
  const second = await listSavedProfiles(env, access, { limit: 1, cursor: first.nextCursor! });
  expect([...first.items, ...second.items].map((item) => item.profile.id))
    .toEqual([profile.id, archived.profile.id].sort());
  expect(second.nextCursor).toBeNull();

  await saveOwnProfile(env, actor.userId, profile.revision, { ...fields, expectedProfileId: profile.id, visibility: "paused" });
  await env.DB.prepare("UPDATE professional_profile SET removal_id=? WHERE id=?")
    .bind(crypto.randomUUID(), archived.profile.id).run();
  expect(await listSavedProfiles(env, access)).toMatchObject({ items: [] });
  await expect(readCompanyTalent(env, access, profile.id)).rejects.toMatchObject({ status: 404 });
  await expect(saveProfile(env, access, profile.id)).rejects.toMatchObject({ status: 404 });
  await expect(unsaveProfile(env, access, profile.id)).rejects.toMatchObject({ status: 404 });
});

it("rechaza la API de otra organización, cursores inválidos y empresas suspendidas sin cachear", async () => {
  const { actor, id, access } = await company();
  const other = await company();
  const { profile } = await professional();
  const headers = await session(actor);
  const path = `/empresas/${id}`;
  const request = (path: string, method = "GET", body?: object, requestHeaders = headers) =>
    searchRoutes.request(path, { headers: requestHeaders, method, body: body && JSON.stringify(body) }, env);
  const privateStatus = async (response: Promise<Response> | Response, status: number) => {
    const result = await response;
    expect(result.status).toBe(status);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    return result;
  };
  await privateStatus(request(path + "/guardados", "GET", undefined, new Headers()), 401);
  await privateStatus(request(`/empresas/${other.id}/guardados`), 404);
  await privateStatus(request(path + "/talento/buscar", "POST", { criteria, page: { cursor: "inválido" } }), 400);
  await privateStatus(request(path + "/talento/buscar", "POST", { criteria }), 200);
  await privateStatus(request(path + "/guardados", "POST", { profileId: profile.id }), 204);
  await privateStatus(request(path + "/guardados/" + profile.id, "DELETE"), 204);
  await privateStatus(request(path + "/guardados/" + profile.id, "DELETE"), 204);
  expect(await listSavedProfiles(env, access)).toMatchObject({ items: [] });

  await env.DB.prepare("UPDATE organization SET status='suspended' WHERE id=?").bind(id).run();
  await privateStatus(request(path + "/talento/buscar", "POST", { criteria }), 403);
  await privateStatus(request(path + "/talento/" + profile.id), 403);
  await privateStatus(request(path + "/guardados"), 403);
  await expect(saveProfile(env, access, profile.id)).rejects.toMatchObject({ status: 403 });
  await expect(unsaveProfile(env, access, profile.id)).rejects.toMatchObject({ status: 403 });

  await env.DB.prepare("UPDATE organization SET status='verified' WHERE id=?").bind(id).run();
  await env.DB.prepare('UPDATE user SET "emailVerified"=0 WHERE id=?').bind(actor.userId).run();
  await expect(searchProfiles(env, access, criteria, {})).rejects.toMatchObject({ status: 404 });
  await expect(saveProfile(env, access, profile.id)).rejects.toMatchObject({ status: 404 });
  await privateStatus(request(path + "/guardados"), 401);
});

it("condiciona el guardado a que el reclutador conserve su membresía al escribir", async () => {
  const { access: owner, id } = await company();
  const recruiter = await account();
  await env.DB.prepare("INSERT INTO organization_member VALUES (?, ?, 'recruiter', ?)")
    .bind(id, recruiter.userId, new Date().toISOString()).run();
  const access = await readCompanyAccess(env, recruiter, id);
  if (!access) throw new Error("Falta la membresía del reclutador de prueba");
  const { profile } = await professional();
  const removingMembership = withDatabase({
    async batch<T>(statements: D1PreparedStatement[]) {
      await env.DB.prepare("DELETE FROM organization_member WHERE org_id=? AND user_id=?")
        .bind(id, recruiter.userId).run();
      return env.DB.batch<T>(statements);
    },
  });
  await expect(saveProfile(removingMembership, access, profile.id)).rejects.toMatchObject({ status: 404 });
  expect(await listSavedProfiles(env, owner)).toEqual({ items: [], nextCursor: null });
});

it("valida valores tipados y normaliza duplicados antes de calcular coincidencias", () => {
  const criterion = (kind: string, value: string) =>
    searchCriteriaSchema.safeParse({ preferred: [], required: [{ kind, value }] }).success;
  expect(criterion("available_by", "2026-02-30")).toBe(false);
  expect(criterion("time_zone", "+05:00")).toBe(false);
  expect(criterion("time_zone", "america/havana")).toBe(true);
  expect(criterion("level", "principal")).toBe(false);
  expect(criterion("language", "es-CU")).toBe(true);
  expect(criterion("modality", "office")).toBe(false);
  expect(searchCriteriaSchema.parse({
    required: [{ kind: "skill", value: "React" }, { kind: "skill", value: " react " }],
    preferred: [{ kind: "skill", value: "REACT" }],
  })).toMatchObject({ required: [{ kind: "skill", value: "react" }], preferred: [] });
});
