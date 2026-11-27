import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import migration from "../../migrations/0030_companies.sql?raw";
import { readActor, type Actor } from "../../workers/auth/actor.ts";
import { readCompanyAccess, requireCompanyAccess } from "../../workers/modules/companies/access.ts";
import { companyRoutes } from "../../workers/modules/companies/http.ts";
import {
  acceptOrganizationInvite,
  createOrganization,
  createOrganizationInvite,
  reviewOrganization,
} from "../../workers/modules/companies/organizations.ts";
import { approveDirectoryModality, createDirectoryCompany, publishDirectoryCompany } from "../../workers/modules/directory/contributions.ts";
import { createOperator, createUser, draft, env, migrateDirectory, resetDirectory, reviewed } from "../directory/fixtures.ts";

vi.mock("../../workers/auth/actor.ts", { spy: true });

beforeAll(async () => {
  await migrateDirectory();
  await env.DB.batch(migration.split(";").map((sql) => sql.trim()).filter(Boolean).map((sql) => env.DB.prepare(sql)));
});

beforeEach(async () => {
  vi.mocked(readActor).mockReset();
  await env.DB.batch(["organization_review", "organization_invite", "organization_member", "organization", "mail_outbox"]
    .map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  await resetDirectory();
});

const input = {
  name: "Firma Nube",
  domain: "Firma.Example.Test",
  countryCode: "es",
  contactEmail: "Empleo@Firma.Example.Test",
  modalities: [
    { kind: "remote_cuba", status: "confirmed", conditions: "Coincidencia con horario de Madrid" },
    { kind: "visa_sponsorship", status: "pending", destinationCountries: ["es"] },
  ],
};

function request(actor: Actor | null, path: string, method = "GET", body?: unknown, origin: string = env.APP_ORIGIN) {
  vi.mocked(readActor).mockResolvedValue(actor);
  return companyRoutes.request(path, {
    method, headers: { origin, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }, env);
}

it("crea la empresa pendiente junto a su dueño y limita la información al tenant", async () => {
  const owner = await createUser();
  const other = await createUser();
  const response = await request(owner, "/empresas", "POST", input);
  expect(response.status).toBe(201);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const { organization } = await response.json<{ organization: { id: string } }>();
  expect(organization).toMatchObject({
    status: "pending", role: "owner", revision: 0, domain: "firma.example.test", countryCode: "ES",
    contactEmail: "empleo@firma.example.test",
    modalities: [
      { kind: "remote_cuba", status: "confirmed", destinationCountries: [] },
      { kind: "visa_sponsorship", status: "pending", destinationCountries: ["ES"] },
    ],
  });
  expect(await readCompanyAccess(env, owner, organization.id)).toMatchObject({
    orgId: organization.id, userId: owner.userId, role: "owner", status: "pending",
  });
  await expect(requireCompanyAccess(env, owner, organization.id, { verified: true })).rejects.toMatchObject({ status: 403 });
  expect(await readCompanyAccess(env, other, organization.id)).toBeNull();
  const foreign = await request(other, `/empresas/${organization.id}`);
  expect(foreign.status).toBe(404);
  expect(foreign.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await foreign.text()).not.toContain("Firma");
  expect(await (await request(other, "/empresas")).json()).toEqual({ organizations: [] });
});

it("registra las decisiones con revisión y detalle reservado, y suspender revoca la búsqueda", async () => {
  const owner = await createUser();
  const operator = await createOperator();
  const company = await createOrganization(env, owner, input);
  const statusPath = `/operaciones/empresas/${company.id}/estado`;
  expect((await request(owner, statusPath, "PATCH", { status: "verified", reason: "Dominio revisado", revision: 0 })).status).toBe(403);
  expect((await request(owner, "/operaciones/empresas")).status).toBe(403);
  const queue = await request(operator, "/operaciones/empresas");
  expect(await queue.json()).toMatchObject({
    organizations: [{ id: company.id, status: "pending", applicant: { email: owner.email } }],
  });
  expect((await request(operator, statusPath, "PATCH", { status: "verified", reason: "Dominio revisado", revision: 0 })).status).toBe(200);
  expect(await requireCompanyAccess(env, owner, company.id, { verified: true })).toMatchObject({ status: "verified" });
  expect((await request(operator, statusPath, "PATCH", { status: "suspended", reason: "Decisión obsoleta", revision: 0 })).status).toBe(409);
  expect((await request(operator, statusPath, "PATCH", { status: "suspended", reason: "Revisión adicional", revision: 1 })).status).toBe(200);
  await expect(requireCompanyAccess(env, owner, company.id, { verified: true })).rejects.toMatchObject({ status: 403 });
  const own = await request(owner, `/empresas/${company.id}`);
  const ownData = await own.json<{ organization: unknown }>();
  expect(ownData).toMatchObject({ organization: { status: "suspended", reviewReason: "Revisión adicional" } });
  expect(ownData.organization).not.toHaveProperty("applicant");
  const { results } = await env.DB.prepare(`
    SELECT a.actor_id AS actorId, a.action, r.reason FROM organization_review r JOIN audit_event a ON a.id = r.audit_id
    WHERE r.org_id = ? ORDER BY r.revision
  `).bind(company.id).all();
  expect(results).toEqual([
    { actorId: operator.userId, action: "organization.verified", reason: "Dominio revisado" },
    { actorId: operator.userId, action: "organization.suspended", reason: "Revisión adicional" },
  ]);
});

it("solo une una ficha pública después de que el operador la verifica", async () => {
  const owner = await createUser();
  const operator = await createOperator();
  const company = await createOrganization(env, owner, input);
  const directory = await createDirectoryCompany(env, operator, draft, reviewed);
  const decision = { status: "verified", reason: "Dominio revisado", revision: 0, directoryId: directory.id };
  await expect(reviewOrganization(env, owner, company.id, decision)).rejects.toMatchObject({ status: 403 });
  await expect(reviewOrganization(env, operator, company.id, decision)).rejects.toMatchObject({ status: 400 });
  await approveDirectoryModality(env, operator, directory.id, directory.revision, "remote_cuba", reviewed);
  await publishDirectoryCompany(env, operator, directory.id, directory.revision, reviewed);
  expect(await reviewOrganization(env, operator, company.id, decision)).toMatchObject({ directoryId: directory.id });
});

it("vincula la invitación al correo verificado durante siete días y conserva la membresía al repetirla", async () => {
  const owner = await createUser();
  const recruiter = await createUser();
  const company = await createOrganization(env, owner, input, reviewed);
  const invite = await createOrganizationInvite(env, owner, company.id, { email: recruiter.email.toUpperCase() }, reviewed);
  expect(invite.expiresAt).toBe("2026-05-08T00:00:00.000Z");
  expect(await createOrganizationInvite(env, owner, company.id, { email: recruiter.email }, reviewed)).toEqual(invite);
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(1);
  await expect(acceptOrganizationInvite(env, owner, invite.id, reviewed)).rejects.toMatchObject({ status: 404 });
  await env.DB.prepare('UPDATE "user" SET "emailVerified" = 0 WHERE id = ?').bind(recruiter.userId).run();
  await expect(acceptOrganizationInvite(env, recruiter, invite.id, reviewed)).rejects.toMatchObject({ status: 404 });
  await env.DB.prepare('UPDATE "user" SET "emailVerified" = 1 WHERE id = ?').bind(recruiter.userId).run();
  await expect(acceptOrganizationInvite(env, recruiter, invite.id, new Date(invite.expiresAt))).rejects.toMatchObject({ status: 404 });
  const accepted = await Promise.all([
    acceptOrganizationInvite(env, recruiter, invite.id, reviewed),
    acceptOrganizationInvite(env, recruiter, invite.id, reviewed),
  ]);
  expect(accepted).toEqual([{ orgId: company.id, role: "recruiter" }, { orgId: company.id, role: "recruiter" }]);
  const ownerInvite = await createOrganizationInvite(env, owner, company.id, { email: owner.email }, reviewed);
  expect(await acceptOrganizationInvite(env, owner, ownerInvite.id, reviewed)).toEqual({ orgId: company.id, role: "owner" });
  expect(await acceptOrganizationInvite(env, owner, ownerInvite.id, reviewed)).toEqual({ orgId: company.id, role: "owner" });
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM organization_member").first("count")).toBe(2);
  const additions = await env.DB.prepare("SELECT actor_id AS actorId FROM audit_event WHERE entity_id = ? AND action = 'organization.member_added'")
    .bind(company.id).all();
  expect(additions.results).toEqual([{ actorId: recruiter.userId }]);
});

it("reserva al dueño las invitaciones y bajas y evita cambios con una sesión suspendida", async () => {
  const owner = await createUser();
  const recruiter = await createUser();
  const company = await createOrganization(env, owner, input);
  const base = `/empresas/${company.id}/miembros`;
  const invitation = await createOrganizationInvite(env, owner, company.id, { email: recruiter.email });
  expect((await request(recruiter, `/empresas/invitaciones/${invitation.id}/aceptar`, "POST")).status).toBe(200);
  expect((await request(recruiter, `${base}/invitaciones`, "POST", { email: "otra@example.test" })).status).toBe(403);
  expect((await request(recruiter, `${base}/${owner.userId}`, "DELETE")).status).toBe(403);
  expect((await request(owner, `${base}/${owner.userId}`, "DELETE")).status).toBe(409);
  expect((await request(owner, `${base}/${recruiter.userId}`, "DELETE", undefined, "https://otro.example.test")).status).toBe(403);
  expect(await (await request(owner, base)).json()).toMatchObject({
    members: [{ userId: owner.userId, role: "owner" }, { userId: recruiter.userId, role: "recruiter" }],
  });
  const secondInvite = await createOrganizationInvite(env, owner, company.id, { email: recruiter.email });
  expect((await request(owner, `${base}/${recruiter.userId}`, "DELETE")).status).toBe(204);
  expect(await readCompanyAccess(env, recruiter, company.id)).toBeNull();
  await expect(acceptOrganizationInvite(env, recruiter, secondInvite.id)).rejects.toMatchObject({ status: 404 });
  await env.DB.prepare('UPDATE "user" SET status = ? WHERE id = ?').bind("suspended", owner.userId).run();
  await expect(createOrganization(env, owner, input)).rejects.toMatchObject({ status: 401 });
  expect((await request(owner, `${base}/invitaciones`, "POST", { email: "otra@example.test" })).status).toBe(404);
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM organization").first("count")).toBe(1);
});

it("bloquea la invitación y el correo si la empresa se suspende antes de persistirlos", async () => {
  const owner = await createUser();
  const operator = await createOperator();
  const company = await createOrganization(env, owner, input);
  const database = env.DB;
  const db = new Proxy(database, {
    get(target, key) {
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          await reviewOrganization(env, operator, company.id, { status: "suspended", reason: "Revisión pendiente", revision: 0 });
          return database.batch(statements);
        };
      }
      return Reflect.get(target, key);
    },
  });
  await expect(createOrganizationInvite({ ...env, DB: db }, owner, company.id, { email: "sin-aviso@example.test" }))
    .rejects.toMatchObject({ status: 403 });
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM organization_invite").first("count")).toBe(0);
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(0);
});

it("aplica los límites diarios de empresa y cuenta incluso con solicitudes concurrentes", async () => {
  const owner = await createUser();
  const recruiter = await createUser();
  const otherOwner = await createUser();
  const now = new Date();
  const [first, second, third, other] = await Promise.all([
    createOrganization(env, owner, input, now),
    createOrganization(env, owner, input, now),
    createOrganization(env, owner, input, now),
    createOrganization(env, otherOwner, input, now),
  ]);
  const send = (orgId: string, email: string, at = now) => createOrganizationInvite(env, owner, orgId, { email }, at);
  const accepted = await send(first.id, recruiter.email);
  await acceptOrganizationInvite(env, recruiter, accepted.id, now);
  const revoked = await send(first.id, "revocada@example.test");
  await env.DB.prepare("UPDATE organization_invite SET revoked_at = ? WHERE id = ?").bind(now.toISOString(), revoked.id).run();

  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, index) => send(first.id, `prueba-${index}@example.test`)));
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
  expect(results.filter(({ status }) => status === "rejected")).toMatchObject(
    Array.from({ length: 2 }, () => ({ reason: { status: 429 } })),
  );
  expect(await send(first.id, recruiter.email)).toEqual(accepted);
  const acrossCompanies = await Promise.allSettled(Array.from({ length: 8 }, (_, index) =>
    send(index % 2 ? second.id : third.id, `otra-${index}@example.test`),
  ));
  expect(acrossCompanies.filter(({ status }) => status === "fulfilled")).toHaveLength(5);
  expect(acrossCompanies.filter(({ status }) => status === "rejected")).toMatchObject(
    Array.from({ length: 3 }, () => ({ reason: { status: 429 } })),
  );
  const limited = await request(owner, `/empresas/${third.id}/miembros/invitaciones`, "POST", { email: "limitada@example.test" });
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ error: { code: "invite_rate_limited" } });
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(10);

  await createOrganizationInvite(env, otherOwner, other.id, { email: "disponible@example.test" }, now);
  const nextDay = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  expect(await send(first.id, "dia-siguiente@example.test", nextDay)).toMatchObject({ email: "dia-siguiente@example.test" });
});

function failInviteMail(inviteId: string, reason: string, uncertain = false) {
  return env.DB.prepare(`
    UPDATE mail_outbox SET status = 'failed', ciphertext = NULL, iv = NULL, failure_code = ?, delivery_uncertain = ?
    WHERE event_key = ?
  `).bind(reason, Number(uncertain), `organization-invite:${inviteId}`).run();
}

it.each(["provider_rejected", "delivery_expired", "invalid_payload"])(
  "reemite una sola vez después de %s y revoca el enlace reemplazado",
  async (reason) => {
    const owner = await createUser();
    const recruiter = await createUser();
    const company = await createOrganization(env, owner, input, reviewed);
    const send = () => createOrganizationInvite(env, owner, company.id, { email: recruiter.email }, reviewed);
    const original = await send();
    await failInviteMail(original.id, reason);

    const replacements = await Promise.all([send(), send()]);
    expect(replacements[0].id).not.toBe(original.id);
    expect(replacements[1]).toEqual(replacements[0]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(2);
    await expect(acceptOrganizationInvite(env, recruiter, original.id, reviewed)).rejects.toMatchObject({ status: 404 });
    await acceptOrganizationInvite(env, recruiter, replacements[0].id, reviewed);

    await failInviteMail(replacements[0].id, reason);
    expect(await send()).toEqual(replacements[0]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(2);
  },
);

it("conserva la invitación que pudo haberse enviado o que ya se entregó", async () => {
  const owner = await createUser();
  const recruiter = await createUser();
  const company = await createOrganization(env, owner, input, reviewed);
  const send = () => createOrganizationInvite(env, owner, company.id, { email: recruiter.email }, reviewed);
  const original = await send();
  await failInviteMail(original.id, "delivery_uncertain", true);
  expect(await send()).toEqual(original);
  await failInviteMail(original.id, "provider_rejected", true);
  expect(await send()).toEqual(original);
  await env.DB.prepare(`
    UPDATE mail_outbox SET status = 'sent', failure_code = NULL, provider_id = 'correo-entregado'
    WHERE event_key = ?
  `).bind(`organization-invite:${original.id}`).run();
  expect(await send()).toEqual(original);
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM mail_outbox").first("count")).toBe(1);
  expect(await acceptOrganizationInvite(env, recruiter, original.id, reviewed)).toEqual({ orgId: company.id, role: "recruiter" });
});
