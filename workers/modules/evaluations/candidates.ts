import type { Actor } from "../../auth/actor.ts";
import { projectCandidateCase, readVacancySnapshot, type CandidateCaseView } from "./cases.ts";
import { commitCaseCommand } from "./commands.ts";
import { inviteExpiresAt, prepareInitialInvite, revokeCaseCredentials } from "./invitations.ts";
import { EvaluationError, missing, type CaseAccess, type CaseRow, type CommandReceipt } from "./model.ts";

export const consentDisclosureVersion = "2026-11-22";
type Response = "accept" | "decline";

export async function listCandidateInvitations(env: Env, actor: Actor): Promise<CandidateCaseView[]> {
  const { results } = await env.DB.prepare(`
    SELECT candidate_case.* FROM evaluation_case candidate_case
    JOIN "user" ON "user".id = candidate_case.candidate_user_id
    WHERE candidate_case.candidate_user_id = ? AND "user"."emailVerified" = 1 AND "user".status = 'active'
    ORDER BY candidate_case.updated_at DESC, candidate_case.id
  `).bind(actor.userId).all<CaseRow>();
  return results.map(projectCandidateCase);
}

export async function respondToInvitation(
  env: Env, access: CaseAccess, response: Response, expectedVersion: number, key: string, at = new Date(),
): Promise<CommandReceipt> {
  if (access.audience !== "candidate") throw missing();
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: { response }, at,
    action: response === "accept" ? "evaluation.invitation_accepted" : "evaluation.invitation_declined",
    changes: { participation: response === "accept" ? "accepted" : "declined" },
    where: {
      sql: `case_status = 'open' AND participation = 'invited'
        AND invitation_expires_at > max(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      bindings: [at.toISOString()],
    },
    statements: ({ at: recordedAt }) => [env.DB.prepare(`
      INSERT INTO evaluation_candidate_decision (case_id, actor_user_id, response, disclosure_version, recorded_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(access.case.id, access.actor?.userId ?? null, response, consentDisclosureVersion, recordedAt)],
  });
}

export async function reissueInvitation(
  env: Env, access: CaseAccess, expectedVersion: number, key: string, at = new Date(),
): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") throw missing();
  const { id, candidate_contact_email: email, candidate_origin: origin, candidate_user_id: accountId,
    organization_name: companyName } = access.case;
  if (!email) throw missing("No encontramos un contacto para esta invitación.");
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: null, at, action: "evaluation.invitation_reissued",
    changes: { invitation_expires_at: inviteExpiresAt(at), participation: "invited" },
    where: {
      sql: `case_status = 'open' AND participation IN ('invited', 'expired')
        AND candidate_contact_email = ? AND candidate_user_id IS ?`,
      bindings: [email, accountId],
    },
    statements: async ({ commandId, at: reissuedAt }) => [
      ...revokeCaseCredentials(env.DB, id, reissuedAt),
      ...await prepareInitialInvite(env, id, { origin, email, accountLinked: accountId !== null }, at, {
        companyName, jobTitle: readVacancySnapshot(access.case).title,
      }, commandId),
    ],
  });
}

export async function linkCandidateAccount(
  env: Env, access: CaseAccess, actor: Actor, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "candidate" || access.case.candidate_origin !== "external") throw missing();
  if (access.sessionHash && actor.email.toLowerCase() !== access.case.candidate_contact_email?.toLowerCase()) throw missing();

  const command = {
    access: { ...access, actor }, expectedVersion, key,
    input: { userId: actor.userId }, action: "evaluation.candidate_account_linked",
    changes: { candidate_user_id: actor.userId },
    where: {
      sql: `candidate_origin = 'external' AND candidate_user_id IS NULL AND EXISTS (
        SELECT 1 FROM "user" WHERE id = ? AND "emailVerified" = 1 AND status = 'active'
          AND lower(email) = lower(evaluation_case.candidate_contact_email)
      )`,
      bindings: [actor.userId],
    },
  };
  try {
    return await commitCaseCommand(env, command);
  } catch (error) {
    if (!(error instanceof EvaluationError) || error.status !== 409 || !access.sessionHash) throw error;
    // A concurrent link can revoke the guest session before the receipt lookup.
    return commitCaseCommand(env, { ...command, access: { ...command.access, sessionHash: null } });
  }
}
