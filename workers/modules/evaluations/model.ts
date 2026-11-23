import type { Actor } from "../../auth/actor.ts";
import { problem } from "../../http/problem.ts";
import { CompanyError, type CompanyRole } from "../companies/access.ts";

export type CaseStatus = "open" | "cancelled" | "delivered";
export type Participation = "invited" | "accepted" | "declined" | "expired" | "withdrawn";
export type CandidateOrigin = "profile" | "external";
export type CaseCriterion = { id: string; kind: "required" | "preferred" | "question"; text: string };
export type CaseRow = {
  id: string;
  org_id: string;
  organization_name: string;
  vacancy_id: string;
  vacancy_snapshot: string;
  criteria: string;
  candidate_origin: CandidateOrigin;
  candidate_user_id: string | null;
  candidate_profile_id: string | null;
  candidate_contact_email: string | null;
  candidate_name: string | null;
  candidate_reference_url: string | null;
  case_status: CaseStatus;
  participation: Participation;
  invitation_expires_at: string;
  evaluator_user_id: string | null;
  version: number;
  last_command_id: string;
  created_at: string;
  updated_at: string;
};

export type CaseAccess =
  | { audience: "company"; case: CaseRow; actor: Actor; role: CompanyRole }
  | { audience: "evaluator"; case: CaseRow; actor: Actor }
  | { audience: "candidate"; case: CaseRow; actor: Actor | null; sessionHash: string | null };

export type CommandReceipt = { caseId: string; version: number; commandId: string };

export class EvaluationError extends CompanyError {}
export const missing = (message = "No encontramos esta evaluación.") =>
  new EvaluationError(404, "not_found", message);
export const invalid = (message = "Revisa los datos de la evaluación.") =>
  new EvaluationError(400, "invalid_input", message);
export const conflict = (message = "La evaluación cambió. Vuelve a cargarla antes de continuar.") =>
  new EvaluationError(409, "conflict", message);

export function effectiveParticipation(row: Pick<CaseRow, "participation" | "invitation_expires_at">, at = new Date()): Participation {
  return row.participation === "invited" && row.invitation_expires_at <= at.toISOString()
    ? "expired"
    : row.participation;
}

export function readExpectedVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw invalid();
  return value;
}

export function evaluationProblem(error: unknown): Response {
  if (error instanceof CompanyError) return problem(error.status, error.code, error.message);
  console.error({ event: "evaluation_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
}
