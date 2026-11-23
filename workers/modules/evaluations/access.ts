import { readActor } from "../../auth/actor.ts";
import { companyMembership, readCompanyAccess } from "../companies/access.ts";
import { readCaseSession } from "./invitations.ts";
import { missing, type CaseAccess, type CaseRow } from "./model.ts";

export type { CaseAccess } from "./model.ts";
export type SqlBinding = string | number | null | ArrayBuffer;
export type CasePredicate = { sql: string; bindings?: readonly SqlBinding[] };

const activeAccount = `EXISTS (
  SELECT 1 FROM "user" access_user WHERE access_user.id = ? AND access_user."emailVerified" = 1
    AND access_user.status = 'active'
)`;

export const activeOperator = `EXISTS (
  SELECT 1 FROM platform_operator access_operator
  JOIN "user" access_user ON access_user.id = access_operator.user_id
  WHERE access_operator.user_id = ? AND access_user."emailVerified" = 1 AND access_user.status = 'active'
)`;

const assignedOperator = `evaluation_case.evaluator_user_id = ? AND ${activeOperator}`;
const ownCandidateCase = `evaluation_case.candidate_user_id = ? AND ${activeAccount}`;
const guestCandidateCase = `evaluation_case.candidate_origin = 'external'
  AND evaluation_case.candidate_user_id IS NULL AND EXISTS (
    SELECT 1 FROM evaluation_candidate_sessions access_session
    WHERE access_session.case_id = evaluation_case.id AND access_session.token_hash = ?
      AND access_session.revoked_at IS NULL
      AND access_session.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  )`;

export function casePermission(access: CaseAccess, ownerOnly = false): CasePredicate {
  switch (access.audience) {
    case "company":
      return {
        sql: `evaluation_case.org_id = ? AND ${companyMembership("evaluation_case.org_id", "?", { verified: true, owner: ownerOnly })}`,
        bindings: [access.case.org_id, access.actor.userId],
      };
    case "evaluator":
      return { sql: assignedOperator, bindings: [access.actor.userId, access.actor.userId] };
    case "candidate":
      if (access.sessionHash) return { sql: guestCandidateCase, bindings: [access.sessionHash] };
      if (access.actor) return { sql: ownCandidateCase, bindings: [access.actor.userId, access.actor.userId] };
      return { sql: "0" };
  }
}

export async function caseAccess(
  env: Env, headers: Headers, caseId: string, audience: CaseAccess["audience"], orgId?: string,
): Promise<CaseAccess | null> {
  const actor = await readActor(env, headers);
  if (audience === "company") {
    if (!actor || !orgId) return null;
    const membership = await readCompanyAccess(env, actor, orgId);
    if (!membership || membership.status !== "verified") return null;
    const row = await env.DB.prepare(`
      SELECT * FROM evaluation_case WHERE id = ? AND org_id = ?
        AND ${companyMembership("evaluation_case.org_id", "?", { verified: true, owner: membership.role === "owner" })}
    `).bind(caseId, orgId, actor.userId).first<CaseRow>();
    return row ? { audience, case: row, actor, role: membership.role } : null;
  }
  if (audience === "evaluator") {
    if (!actor) return null;
    const row = await env.DB.prepare(`
      SELECT * FROM evaluation_case WHERE id = ? AND ${assignedOperator}
    `).bind(caseId, actor.userId, actor.userId).first<CaseRow>();
    return row ? { audience, case: row, actor } : null;
  }
  if (actor) {
    const row = await env.DB.prepare(`
      SELECT * FROM evaluation_case WHERE id = ? AND ${ownCandidateCase}
    `).bind(caseId, actor.userId, actor.userId).first<CaseRow>();
    if (row) return { audience, case: row, actor, sessionHash: null };
  }

  const sessionHash = await readCaseSession(env, headers, caseId);
  if (!sessionHash) return null;
  const row = await env.DB.prepare(`
    SELECT * FROM evaluation_case WHERE id = ? AND ${guestCandidateCase}
  `).bind(caseId, sessionHash).first<CaseRow>();
  return row ? { audience, case: row, actor: null, sessionHash } : null;
}

export async function requireCaseAccess(
  env: Env, headers: Headers, caseId: string, audience: CaseAccess["audience"], orgId?: string,
): Promise<CaseAccess> {
  const access = await caseAccess(env, headers, caseId, audience, orgId);
  if (!access) throw missing();
  return access;
}
