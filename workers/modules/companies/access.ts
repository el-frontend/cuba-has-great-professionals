import type { MiddlewareHandler } from "hono";
import { readActor, type Actor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";

export type CompanyRole = "owner" | "recruiter";
export type CompanyStatus = "pending" | "verified" | "suspended";
export type CompanyAccess = { orgId: string; userId: string; role: CompanyRole; status: CompanyStatus };
export type CompanyBindings = { Bindings: Env; Variables: { companyActor: Actor } };

export class CompanyError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 429, readonly code: string, message: string) {
    super(message);
  }
}

export function companyProblem(error: unknown) {
  if (!(error instanceof CompanyError)) throw error;
  return problem(error.status, error.code, error.message);
}

export const companyMissing = () => new CompanyError(404, "not_found", "No encontramos esta organización.");
export const companyUnauthenticated = () =>
  new CompanyError(401, "unauthenticated", "Inicia sesión con una cuenta verificada.");

export function companyMembership(
  orgIdSql: string,
  userIdSql: string,
  requirements: { verified?: boolean; owner?: boolean; writable?: boolean } = {},
): string {
  const filters = [
    requirements.owner ? "access_member.role = 'owner'" : "",
    requirements.verified ? "access_org.status = 'verified'" : "",
    requirements.writable ? "access_org.status <> 'suspended'" : "",
  ].filter(Boolean);
  return `EXISTS (
    SELECT 1 FROM organization_member access_member
    JOIN organization access_org ON access_org.id = access_member.org_id
    JOIN "user" access_actor ON access_actor.id = access_member.user_id
    WHERE access_member.org_id = ${orgIdSql} AND access_member.user_id = ${userIdSql}
      AND access_actor."emailVerified" = 1 AND access_actor.status = 'active'
      ${filters.map((filter) => `AND ${filter}`).join(" ")}
  )`;
}

export function verifiedCompanyMembership(orgIdSql: string, userIdSql: string): string {
  return companyMembership(orgIdSql, userIdSql, { verified: true });
}

export function readCompanyAccess(env: Env, actor: Actor, orgId: string): Promise<CompanyAccess | null> {
  return readCompanyAccessByUser(env, actor.userId, orgId);
}

export function readCompanyAccessByUser(env: Env, userId: string, orgId: string): Promise<CompanyAccess | null> {
  return env.DB.prepare(`
    SELECT o.id AS orgId, m.user_id AS userId, m.role, o.status
    FROM organization_member m
    JOIN organization o ON o.id = m.org_id
    JOIN "user" u ON u.id = m.user_id
    WHERE m.org_id = ? AND m.user_id = ? AND u."emailVerified" = 1 AND u.status = 'active'
  `).bind(orgId, userId).first<CompanyAccess>();
}

export async function requireCompanyAccess(
  env: Env, actor: Actor, orgId: string,
  requirements: { verified?: boolean; owner?: boolean; writable?: boolean } = {},
): Promise<CompanyAccess> {
  const access = await readCompanyAccess(env, actor, orgId);
  if (!access) throw companyMissing();
  if (requirements.owner && access.role !== "owner") {
    throw new CompanyError(403, "owner_required", "El dueño administra los miembros de la organización.");
  }
  if (requirements.verified && access.status !== "verified") {
    throw new CompanyError(403, "organization_unverified", "La organización debe estar verificada.");
  }
  if (requirements.writable && access.status === "suspended") {
    throw new CompanyError(403, "organization_suspended", "La organización está suspendida.");
  }
  return access;
}

export const companyAuth: MiddlewareHandler<CompanyBindings> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const request = c.req.raw;
  if (request.method !== "GET" && request.method !== "HEAD" && !isTrustedAuthOrigin(c.env, request)) {
    return problem(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
  }
  const actor = await readActor(c.env, request.headers);
  if (!actor) return companyProblem(companyUnauthenticated());
  c.set("companyActor", actor);
  await next();
};
