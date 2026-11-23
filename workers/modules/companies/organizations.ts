import { z } from "zod";
import { isOperator, type Actor } from "../../auth/actor.ts";
import { prepareMail } from "../../operations/mail.ts";
import { modalityKinds, readPublishedCompany } from "../directory/directory.ts";
import {
  CompanyError, companyMembership, companyMissing, companyUnauthenticated, requireCompanyAccess,
  type CompanyRole, type CompanyStatus,
} from "./access.ts";

const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const domainLabel = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const domain = z.string().trim().toLowerCase().transform((value) => value.replace(/\.$/, ""))
  .pipe(z.string().max(253).regex(new RegExp(`^(?:${domainLabel}\\.)+${domainLabel}$`)));
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const modalitySchema = z.strictObject({
  kind: z.enum(modalityKinds),
  status: z.enum(["pending", "confirmed"]),
  conditions: z.string().trim().max(2000).default(""),
  destinationCountries: z.array(country).max(20).default([]),
}).refine(({ kind, status, destinationCountries }) =>
  kind === "visa_sponsorship"
    ? status === "pending" || destinationCountries.length > 0
    : destinationCountries.length === 0,
).transform((value) => ({ ...value, destinationCountries: [...new Set(value.destinationCountries)] }));
const organizationSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  domain,
  countryCode: country,
  contactEmail: email,
  modalities: z.array(modalitySchema).max(2).refine((items) => new Set(items.map(({ kind }) => kind)).size === items.length)
    .default([]),
});
const inviteSchema = z.strictObject({ email });
const day = 24 * 60 * 60 * 1000;
const invitesPerOrganization = 5;
const invitesPerAccount = 10;
const reviewSchema = z.strictObject({
  status: z.enum(["verified", "suspended"]),
  reason: z.string().trim().min(1).max(2000),
  revision: z.number().int().min(0),
  directoryId: z.string().trim().min(1).max(80).nullable().optional(),
});

export type OrganizationStatus = CompanyStatus;
export type Organization = z.infer<typeof organizationSchema> & {
  id: string;
  status: OrganizationStatus;
  reviewReason: string | null;
  reviewedAt: string | null;
  directoryId: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
export type OrganizationMembership = Organization & { role: CompanyRole };
export type OrganizationForReview = Organization & { applicant: { name: string; email: string } | null };
export type OrganizationMember = { userId: string; name: string; email: string; role: CompanyRole; createdAt: string };
export type OrganizationInvite = { id: string; email: string; createdAt: string; expiresAt: string };

type OrganizationRow = Omit<Organization, "modalities"> & { modalities: string };
type MembershipRow = OrganizationRow & { role: CompanyRole };
type ReviewRow = OrganizationRow & { applicantName: string | null; applicantEmail: string | null };

const organizationColumns = (prefix: string) => `
  ${prefix}id, ${prefix}name, ${prefix}domain, ${prefix}country_code AS countryCode, ${prefix}contact_email AS contactEmail,
  ${prefix}status, ${prefix}modalities, ${prefix}review_reason AS reviewReason, ${prefix}reviewed_at AS reviewedAt,
  ${prefix}directory_id AS directoryId, ${prefix}revision, ${prefix}created_at AS createdAt, ${prefix}updated_at AS updatedAt
`;
const organizationMemberRead = `
  SELECT ${organizationColumns("o.")}, m.role
  FROM organization o
  JOIN organization_member m ON m.org_id = o.id
  JOIN "user" u ON u.id = m.user_id
  WHERE m.user_id = ?1 AND u."emailVerified" = 1 AND u.status = 'active'
`;
const liveInvite = (at: string, prefix = "") =>
  `${prefix}accepted_at IS NULL AND ${prefix}revoked_at IS NULL AND ${prefix}expires_at > ${at}`;
const inviteColumns = "id, email, created_at AS createdAt, expires_at AS expiresAt";
const terminalInviteDelivery = (inviteId: string) => `EXISTS (
  SELECT 1 FROM mail_outbox WHERE event_key = 'organization-invite:' || ${inviteId}
    AND status = 'failed' AND delivery_uncertain = 0
    AND failure_code IN ('provider_rejected', 'delivery_expired', 'invalid_payload')
)`;
const existingInvite = `
  SELECT i.id FROM organization_invite i
  WHERE i.org_id = ?1 AND i.email = ?2 AND (
    (${liveInvite("?3", "i.")} AND NOT ${terminalInviteDelivery("i.id")})
    OR (i.accepted_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM organization_member m JOIN "user" u ON u.id = m.user_id
      WHERE m.org_id = i.org_id AND m.user_id = i.accepted_by AND lower(u.email) = i.email
    ))
  )
`;
const activeOwner = (orgId: string, userId: string) => companyMembership(orgId, userId, { owner: true, writable: true });
const operatorPermission = (userId: string) => `EXISTS (
  SELECT 1 FROM platform_operator op JOIN "user" u ON u.id = op.user_id
  WHERE op.user_id = ${userId} AND u."emailVerified" = 1 AND u.status = 'active'
)`;

function project<T extends OrganizationRow>(row: T): Omit<T, "modalities"> & Pick<Organization, "modalities"> {
  return { ...row, modalities: JSON.parse(row.modalities) as Organization["modalities"] };
}

function parse<T>(schema: z.ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new CompanyError(400, "invalid_input", message);
  return result.data;
}

function changedAudit(env: Env, auditId: string, actor: Actor, action: string, orgId: string, at: string) {
  return env.DB.prepare(`
    INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
    SELECT ?, ?, ?, 'organization', ?, ? WHERE changes() = 1
  `).bind(auditId, actor.userId, action, orgId, at);
}

async function requireOperator(env: Env, actor: Actor) {
  if (!(await isOperator(env, actor))) throw new CompanyError(403, "forbidden", "Se requiere acceso de operación.");
}

export async function listOrganizations(env: Env, actor: Actor): Promise<OrganizationMembership[]> {
  const { results } = await env.DB.prepare(`${organizationMemberRead} ORDER BY o.name, o.id`)
    .bind(actor.userId).all<MembershipRow>();
  return results.map(project);
}

export async function readOrganization(env: Env, actor: Actor, orgId: string): Promise<OrganizationMembership> {
  const row = await env.DB.prepare(`${organizationMemberRead} AND o.id = ?2`).bind(actor.userId, orgId).first<MembershipRow>();
  if (!row) throw companyMissing();
  return project(row);
}

export async function createOrganization(
  env: Env, actor: Actor, input: unknown, now = new Date(),
): Promise<OrganizationMembership> {
  const fields = parse(organizationSchema, input, "Revisa el nombre, dominio, país, correo empresarial y modalidades.");
  const id = crypto.randomUUID();
  const at = now.toISOString();
  const [result] = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO organization (id, name, domain, country_code, contact_email, modalities, created_at, updated_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7 FROM "user"
      WHERE id = ?8 AND "emailVerified" = 1 AND status = 'active'
    `).bind(id, fields.name, fields.domain, fields.countryCode, fields.contactEmail, JSON.stringify(fields.modalities), at, actor.userId),
    env.DB.prepare(`
      INSERT INTO organization_member (org_id, user_id, role, created_at)
      SELECT ?, ?, 'owner', ? WHERE changes() = 1
    `).bind(id, actor.userId, at),
    changedAudit(env, crypto.randomUUID(), actor, "organization.created", id, at),
  ]);
  if (!result.meta.changes) throw companyUnauthenticated();
  return { ...fields, id, role: "owner", status: "pending", revision: 0, directoryId: null, reviewReason: null, reviewedAt: null,
    createdAt: at, updatedAt: at };
}

export async function listOrganizationMembers(env: Env, actor: Actor, orgId: string, now = new Date()): Promise<{
  members: OrganizationMember[]; invitations: OrganizationInvite[];
}> {
  await requireCompanyAccess(env, actor, orgId, { owner: true });
  const canRead = companyMembership("?1", "?2", { owner: true });
  const [members, invitations] = await env.DB.batch([
    env.DB.prepare(`
      SELECT u.id AS userId, u.name, u.email, m.role, m.created_at AS createdAt
      FROM organization_member m JOIN "user" u ON u.id = m.user_id
      WHERE m.org_id = ?1 AND ${canRead}
      ORDER BY m.role, u.name, u.id
    `).bind(orgId, actor.userId),
    env.DB.prepare(`
      SELECT ${inviteColumns} FROM organization_invite
      WHERE org_id = ?1 AND ${canRead} AND ${liveInvite("?3")}
      ORDER BY created_at DESC, id
    `).bind(orgId, actor.userId, now.toISOString()),
  ]);
  if (!members.results.length) throw companyMissing();
  return { members: members.results as OrganizationMember[], invitations: invitations.results as OrganizationInvite[] };
}

export async function createOrganizationInvite(
  env: Env, actor: Actor, orgId: string, input: unknown, now = new Date(),
): Promise<OrganizationInvite> {
  const requirements = { owner: true, writable: true };
  await requireCompanyAccess(env, actor, orgId, requirements);
  const fields = parse(inviteSchema, input, "Indica un correo válido para la invitación.");
  const id = crypto.randomUUID();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 7 * day).toISOString();
  const since = new Date(now.getTime() - day).toISOString();
  const url = new URL("/organizaciones", env.APP_ORIGIN);
  url.searchParams.set("invitacion", id);
  const mail = await prepareMail(env, {
    eventKey: `organization-invite:${id}`, to: fields.email, template: "organization-invite", data: { url: url.toString() },
  }, { onlyAfterChange: true });
  const [, , , lookup] = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO organization_invite (id, org_id, email, created_by, created_at, expires_at)
      SELECT ?5, ?1, ?2, ?4, ?3, ?6 WHERE ${activeOwner("?1", "?4")}
        AND NOT EXISTS (${existingInvite})
        AND (SELECT count(*) FROM organization_invite WHERE org_id = ?1 AND created_at > ?7) < ?8
        AND (SELECT count(*) FROM organization_invite WHERE created_by = ?4 AND created_at > ?7) < ?9
    `).bind(orgId, fields.email, createdAt, actor.userId, id, expiresAt, since, invitesPerOrganization, invitesPerAccount),
    mail,
    env.DB.prepare(`
      UPDATE organization_invite SET revoked_at = ?3
      WHERE org_id = ?1 AND email = ?2 AND ${liveInvite("?3")}
        AND changes() = 1 AND ${terminalInviteDelivery("organization_invite.id")}
    `).bind(orgId, fields.email, createdAt),
    env.DB.prepare(`
      SELECT ${inviteColumns}
      FROM (SELECT 1) LEFT JOIN organization_invite
        ON id = (${existingInvite} ORDER BY i.created_at DESC, i.id LIMIT 1)
      WHERE ${activeOwner("?1", "?4")}
    `).bind(orgId, fields.email, createdAt, actor.userId),
  ]);
  const invitation = lookup.results[0] as OrganizationInvite | { id: null } | undefined;
  if (!invitation) {
    await requireCompanyAccess(env, actor, orgId, requirements);
    throw companyMissing();
  }
  if (invitation.id === null) {
    throw new CompanyError(429, "invite_rate_limited", "Alcanzaste el límite de invitaciones de las últimas 24 horas. Vuelve a intentarlo más tarde.");
  }
  return invitation;
}

export async function acceptOrganizationInvite(env: Env, actor: Actor, inviteId: string, now = new Date()): Promise<{
  orgId: string; role: CompanyRole;
}> {
  const at = now.toISOString();
  const recipient = `EXISTS (SELECT 1 FROM "user" u WHERE u.id = ?2 AND u."emailVerified" = 1
    AND u.status = 'active' AND lower(u.email) = organization_invite.email)`;
  const writableOrganization = `EXISTS (
    SELECT 1 FROM organization o WHERE o.id = organization_invite.org_id AND o.status <> 'suspended'
  )`;
  const [, , , accepted] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE organization_invite SET accepted_by = ?2, accepted_at = ?3
      WHERE id = ?1 AND ${liveInvite("?3")} AND ${recipient} AND ${writableOrganization}
    `).bind(inviteId, actor.userId, at),
    env.DB.prepare(`
      INSERT INTO organization_member (org_id, user_id, role, created_at)
      SELECT org_id, accepted_by, 'recruiter', accepted_at FROM organization_invite
      WHERE id = ? AND changes() = 1
      ON CONFLICT (org_id, user_id) DO NOTHING
    `).bind(inviteId),
    env.DB.prepare(`
      INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
      SELECT ?1, ?2, 'organization.member_added', 'organization', org_id, ?3
      FROM organization_invite WHERE id = ?4 AND changes() = 1
    `).bind(crypto.randomUUID(), actor.userId, at, inviteId),
    env.DB.prepare(`
      SELECT org_id AS orgId,
        (SELECT m.role FROM organization_member m WHERE m.org_id = organization_invite.org_id AND m.user_id = ?2) AS role
      FROM organization_invite
      WHERE id = ?1 AND accepted_by = ?2 AND expires_at > ?3 AND ${recipient} AND ${writableOrganization}
        AND ${companyMembership("organization_invite.org_id", "?2")}
    `).bind(inviteId, actor.userId, at),
  ]);
  const membership = accepted.results[0] as { orgId: string; role: CompanyRole } | undefined;
  if (!membership) throw new CompanyError(404, "not_found", "Esta invitación no está disponible para tu cuenta.");
  return membership;
}

export async function removeOrganizationMember(env: Env, actor: Actor, orgId: string, userId: string, now = new Date()) {
  const requirements = { owner: true, writable: true };
  await requireCompanyAccess(env, actor, orgId, requirements);
  const at = now.toISOString();
  const [removed] = await env.DB.batch([
    env.DB.prepare(`
      DELETE FROM organization_member
      WHERE org_id = ?1 AND user_id = ?2 AND role = 'recruiter' AND ${activeOwner("?1", "?3")}
    `).bind(orgId, userId, actor.userId),
    changedAudit(env, crypto.randomUUID(), actor, "organization.member_removed", orgId, at),
    env.DB.prepare(`
      UPDATE organization_invite SET revoked_at = ?3
      WHERE org_id = ?1 AND email = (SELECT lower(email) FROM "user" WHERE id = ?2)
        AND ${liveInvite("?3")} AND changes() = 1
    `).bind(orgId, userId, at),
  ]);
  if (removed.meta.changes) return;
  await requireCompanyAccess(env, actor, orgId, requirements);
  if (userId === actor.userId) throw new CompanyError(409, "owner_cannot_be_removed", "La organización debe conservar su dueño.");
  throw new CompanyError(404, "not_found", "No encontramos este miembro.");
}

export async function listOrganizationsForReview(env: Env, actor: Actor): Promise<OrganizationForReview[]> {
  await requireOperator(env, actor);
  const { results } = await env.DB.prepare(`
    SELECT ${organizationColumns("o.")}, applicant.name AS applicantName, applicant.email AS applicantEmail
    FROM organization o
    LEFT JOIN organization_member m ON m.org_id = o.id AND m.role = 'owner'
    LEFT JOIN "user" applicant ON applicant.id = m.user_id
    WHERE ${operatorPermission("?1")}
    ORDER BY (o.status <> 'pending'), o.updated_at DESC, o.id
  `).bind(actor.userId).all<ReviewRow>();
  return results.map(({ applicantName, applicantEmail, ...row }) => ({
    ...project(row),
    applicant: applicantName !== null && applicantEmail !== null ? { name: applicantName, email: applicantEmail } : null,
  }));
}

export async function reviewOrganization(
  env: Env, actor: Actor, orgId: string, input: unknown, now = new Date(),
): Promise<Organization> {
  await requireOperator(env, actor);
  const { status, reason, revision, directoryId } = parse(reviewSchema, input, "Revisa el estado, el motivo y la revisión de la organización.");
  const unavailableDirectory = () => new CompanyError(400, "invalid_input", "Selecciona una ficha publicada del directorio.");
  if (directoryId && !(await readPublishedCompany(env, directoryId))) throw unavailableDirectory();
  const at = now.toISOString();
  const auditId = crypto.randomUUID();
  const [updated] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE organization SET status = ?1, review_reason = ?2, reviewed_at = ?3, reviewed_by = ?4,
        directory_id = CASE WHEN ?5 = 1 THEN ?6 ELSE directory_id END, revision = revision + 1, updated_at = ?3
      WHERE id = ?7 AND revision = ?8 AND ${operatorPermission("?4")} AND (?6 IS NULL OR EXISTS (
        SELECT 1 FROM directory_company d JOIN directory_revision r ON r.company_id = d.id AND r.revision = d.published_revision
        WHERE d.id = ?6 AND d.status = 'published'
      ))
      RETURNING ${organizationColumns("")}
    `).bind(status, reason, at, actor.userId, Number(directoryId !== undefined), directoryId ?? null, orgId, revision),
    changedAudit(env, auditId, actor, `organization.${status}`, orgId, at),
    env.DB.prepare(`
      INSERT INTO organization_review (audit_id, org_id, revision, status, reason, directory_id)
      SELECT ?1, id, revision, status, review_reason, directory_id
      FROM organization WHERE id = ?2 AND changes() = 1
    `).bind(auditId, orgId),
  ]);
  const row = updated.results[0] as OrganizationRow | undefined;
  if (row) return project(row);
  await requireOperator(env, actor);
  const current = await env.DB.prepare("SELECT revision FROM organization WHERE id = ?").bind(orgId).first<number>("revision");
  if (current === null) throw companyMissing();
  if (current !== revision) throw new CompanyError(409, "conflict", "Recarga la organización antes de guardar la decisión.");
  throw unavailableDirectory();
}
