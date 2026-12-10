import { z } from "zod";
import { isOperator, type Actor } from "../../auth/actor.ts";
import { auditStatement } from "../../operations/audit.ts";
import { requireCompanyAccess, verifiedCompanyMembership } from "../companies/access.ts";
import { readActiveVacancy, type VacancySnapshot } from "../companies/vacancies.ts";
import { readProfileContactTarget } from "../profiles/profiles.ts";
import { activeOperator } from "./access.ts";
import {
  commandInputHash, commitCaseCommand, isCommandRace, readCommandReceipt, receiptStatement, requireCommandKey,
} from "./commands.ts";
import { invitationRecipientKey, invitationUsageWindow, inviteExpiresAt, prepareInitialInvite } from "./invitations.ts";
import {
  conflict, effectiveParticipation, EvaluationError, invalid, missing,
  type CaseAccess, type CaseCriterion, type CaseRow, type CommandReceipt,
} from "./model.ts";

export type { CaseRow } from "./model.ts";

const identifier = z.string().trim().min(1).max(128);
const candidateReference = z.string().trim().max(2048).url().refine((value) => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password;
});
const createInputSchema = z.strictObject({
  vacancyId: identifier,
  questions: z.array(z.string().trim().min(1).max(600)).min(1).max(30),
  candidate: z.discriminatedUnion("origin", [
    z.strictObject({ origin: z.literal("profile"), profileId: identifier }),
    z.strictObject({
      origin: z.literal("external"),
      email: z.string().trim().max(254).toLowerCase().email(),
      name: z.string().trim().min(1).max(120).optional(),
      referenceUrl: candidateReference.optional(),
    }),
  ]),
});

export type CreateCaseInput = z.input<typeof createInputSchema>;

const dailyInvitationsPerOrganization = 10;
const dailyInvitationsPerRecipient = 3;

function invitationQuota(orgId: string, recipientKey: string, cutoff: string) {
  return `
    (SELECT COUNT(*) FROM evaluation_invitation_usage WHERE org_id = ${orgId} AND created_at > ${cutoff}) < ${dailyInvitationsPerOrganization}
    AND (SELECT COUNT(*) FROM evaluation_invitation_usage
      WHERE org_id = ${orgId} AND recipient_key = ${recipientKey} AND created_at > ${cutoff}) < ${dailyInvitationsPerRecipient}`;
}

const contactPin = `EXISTS (
  SELECT 1 FROM searchable_profile_fields s
  JOIN professional_profile p ON p.id = s.profile_id
  JOIN "user" candidate ON candidate.id = p.user_id
  WHERE p.id = ?9 AND p.user_id = ?8 AND p.contact_allowed = 1 AND candidate.email = ?10
    AND json_extract(p.data_json, '$.displayName') IS ?11
)`;

function buildCriteria(vacancy: VacancySnapshot, questions: string[]): CaseCriterion[] {
  const groups = [
    ["required", vacancy.required],
    ["preferred", vacancy.preferred],
    ["question", questions],
  ] as const;
  return groups.flatMap(([kind, values]) => values.map((text) => ({ id: crypto.randomUUID(), kind, text })));
}

async function readContact(env: Env, candidate: CreateCaseInput["candidate"]) {
  if (candidate.origin === "external") {
    return { userId: null, profileId: null, email: candidate.email, name: candidate.name ?? null, reference: candidate.referenceUrl ?? null };
  }
  const target = await readProfileContactTarget(env, candidate.profileId);
  if (!target) throw missing("No encontramos un perfil disponible para contacto.");
  const name = await env.DB.prepare(`
    SELECT json_extract(data_json, '$.displayName') AS name FROM professional_profile WHERE id = ?
  `).bind(candidate.profileId).first<string>("name");
  return { ...target, profileId: candidate.profileId, name, reference: null };
}

export async function createCase(env: Env, actor: Actor, orgId: string, input: unknown, key: string): Promise<CommandReceipt> {
  await requireCompanyAccess(env, actor, orgId, { verified: true });
  const parsed = createInputSchema.safeParse(input);
  if (!parsed.success) throw invalid();
  const { vacancyId, questions, candidate } = parsed.data;
  const scope = JSON.stringify(["create", orgId]);
  const hash = await commandInputHash(parsed.data);
  const scoped = { scope, key: requireCommandKey(key), hash };
  const permission = {
    sql: `evaluation_case.org_id = ? AND ${verifiedCompanyMembership("evaluation_case.org_id", "?")}`,
    bindings: [orgId, actor.userId],
  };
  const replay = () => readCommandReceipt(env.DB, scoped, permission);
  const prior = await replay();
  if (prior) return prior;

  const vacancy = await readActiveVacancy(env, orgId, vacancyId);
  if (!vacancy) throw missing("No encontramos una vacante activa.");
  const { id: _id, ...vacancyFields } = vacancy;
  const source = await env.DB.prepare(`
    SELECT v.revision, o.name FROM vacancy v JOIN organization o ON o.id = v.org_id
    WHERE v.id = ? AND v.org_id = ? AND v.status = 'active' AND json(v.data_json) = json(?)
  `).bind(vacancyId, orgId, JSON.stringify(vacancyFields)).first<{ revision: number; name: string }>();
  if (!source) throw conflict();
  const contact = await readContact(env, candidate);

  const created = new Date();
  const at = created.toISOString();
  const cutoff = new Date(created.getTime() - invitationUsageWindow).toISOString();
  const recipientKey = await invitationRecipientKey(env.BETTER_AUTH_SECRET, orgId, contact.email);
  const expires = inviteExpiresAt(created);
  const receipt = { caseId: crypto.randomUUID(), commandId: crypto.randomUUID(), version: 1 };
  const criteria = buildCriteria(vacancy, questions);
  const write = env.DB.prepare(`
    INSERT INTO evaluation_case (
      id, org_id, organization_name, vacancy_id, vacancy_snapshot, criteria,
      candidate_origin, candidate_user_id, candidate_profile_id, candidate_contact_email,
      candidate_name, candidate_reference_url, case_status, participation, invitation_expires_at,
      version, last_command_id, created_at, updated_at
    )
    SELECT ?1, v.org_id, o.name, v.id, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12,
      'open', 'invited', ?13, 1, ?14, ?15, ?15
    FROM vacancy v JOIN organization o ON o.id = v.org_id
    WHERE v.org_id = ?2 AND v.id = ?3 AND v.revision = ?4 AND v.status = 'active'
      AND o.name = ?16 AND json(v.data_json) = json(?17)
      AND ${verifiedCompanyMembership("v.org_id", "?18")}
      AND (?7 = 'external' OR ${contactPin})
      AND (${invitationQuota("v.org_id", "?19", "?20")})
  `).bind(
    receipt.caseId, orgId, vacancyId, source.revision, JSON.stringify(vacancy), JSON.stringify(criteria),
    candidate.origin, contact.userId, contact.profileId, contact.email, contact.name, contact.reference,
    expires, receipt.commandId, at, source.name, JSON.stringify(vacancyFields), actor.userId, recipientKey, cutoff,
  );
  const invitation = await prepareInitialInvite(env, receipt.caseId, {
    origin: candidate.origin, email: contact.email,
  }, created, {
    companyName: source.name,
    jobTitle: vacancy.title,
  });
  try {
    await env.DB.batch([
      write,
      receiptStatement(env.DB, { ...scoped, receipt, at }),
      env.DB.prepare(`
        INSERT INTO evaluation_invitation_usage (id, org_id, recipient_key, created_at) VALUES (?, ?, ?, ?)
      `).bind(receipt.caseId, orgId, recipientKey, at),
      ...invitation,
      auditStatement(env.DB, {
        actorId: actor.userId, action: "evaluation.created", entityType: "evaluation_case", entityId: receipt.caseId, at,
      }),
    ]);
  } catch (error) {
    if (!isCommandRace(error)) throw error;
    const concurrent = await replay();
    if (concurrent) return concurrent;
    await requireCompanyAccess(env, actor, orgId, { verified: true });
    if (!await readActiveVacancy(env, orgId, vacancyId)) throw missing("No encontramos una vacante activa.");
    if (candidate.origin === "profile" && !await readProfileContactTarget(env, candidate.profileId)) {
      throw missing("No encontramos un perfil disponible para contacto.");
    }
    if (await env.DB.prepare(`SELECT 1 WHERE NOT (${invitationQuota("?1", "?2", "?3")})`)
      .bind(orgId, recipientKey, cutoff).first()) {
      throw new EvaluationError(429, "evaluation_invitation_limit", "Alcanzaste el límite de invitaciones. Inténtalo más tarde.");
    }
    throw conflict();
  }
  return receipt;
}

export function readVacancySnapshot(row: CaseRow): VacancySnapshot {
  return JSON.parse(row.vacancy_snapshot) as VacancySnapshot;
}

export function readCaseCriteria(row: CaseRow): CaseCriterion[] {
  return JSON.parse(row.criteria) as CaseCriterion[];
}

type SummaryRow = Pick<CaseRow, "id" | "org_id" | "organization_name" | "case_status" | "participation" | "invitation_expires_at" | "version">;
type StaffSummaryRow = SummaryRow & Pick<CaseRow, "evaluator_user_id" | "created_at" | "updated_at">;

function caseSummary(row: SummaryRow) {
  return {
    id: row.id,
    orgId: row.org_id,
    companyName: row.organization_name,
    caseStatus: row.case_status,
    participation: effectiveParticipation(row),
    invitationExpiresAt: row.invitation_expires_at,
    version: row.version,
  };
}

function staffSummary(row: StaffSummaryRow) {
  return {
    ...caseSummary(row),
    assigned: row.evaluator_user_id !== null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function staffCase(row: CaseRow) {
  return {
    ...staffSummary(row),
    vacancy: readVacancySnapshot(row),
    criteria: readCaseCriteria(row),
    candidate: { origin: row.candidate_origin, name: row.candidate_name },
  };
}

export function projectCompanyCase(access: Extract<CaseAccess, { audience: "company" }>) {
  return { ...staffCase(access.case), role: access.role };
}

export function projectCandidateCase(row: CaseRow) {
  const { id, title, level, responsibilities } = readVacancySnapshot(row);
  return {
    ...caseSummary(row),
    vacancy: { id, title, level, responsibilities },
    criteria: readCaseCriteria(row),
    canLinkAccount: row.candidate_origin === "external" && row.candidate_user_id === null,
  };
}

export function projectEvaluatorCase(row: CaseRow) {
  return {
    ...staffCase(row),
    candidateReferenceUrl: row.participation === "accepted" ? row.candidate_reference_url : null,
  };
}

export type CompanyCaseView = ReturnType<typeof projectCompanyCase>;
export type CandidateCaseView = ReturnType<typeof projectCandidateCase>;
export type EvaluatorCaseView = ReturnType<typeof projectEvaluatorCase>;

export async function listCompanyCases(env: Env, actor: Actor, orgId: string): Promise<CompanyCaseView[]> {
  await requireCompanyAccess(env, actor, orgId, { verified: true });
  const { results } = await env.DB.prepare(`
    SELECT evaluation_case.*, m.role
    FROM evaluation_case JOIN organization_member m ON m.org_id = evaluation_case.org_id AND m.user_id = ?2
    WHERE evaluation_case.org_id = ?1 AND ${verifiedCompanyMembership("evaluation_case.org_id", "?2")}
    ORDER BY evaluation_case.updated_at DESC, evaluation_case.id
  `).bind(orgId, actor.userId).all<CaseRow & { role: Extract<CaseAccess, { audience: "company" }>["role"] }>();
  return results.map((row) => projectCompanyCase({ audience: "company", case: row, actor, role: row.role }));
}

type QueueRow = StaffSummaryRow & { vacancy_title: string };

export async function listEvaluatorCases(env: Env, actor: Actor) {
  if (!await isOperator(env, actor)) throw new EvaluationError(403, "forbidden", "Esta área es para operadores.");
  const { results } = await env.DB.prepare(`
    SELECT id, org_id, organization_name, version, case_status, participation, invitation_expires_at,
      evaluator_user_id, created_at, updated_at, json_extract(vacancy_snapshot, '$.title') AS vacancy_title
    FROM evaluation_case
    WHERE (evaluator_user_id = ? OR (evaluator_user_id IS NULL AND case_status = 'open'))
      AND ${activeOperator}
    ORDER BY evaluator_user_id IS NOT NULL, updated_at DESC, id
  `).bind(actor.userId, actor.userId).all<QueueRow>();
  return results.map((row) => ({
    ...staffSummary(row),
    vacancyTitle: row.vacancy_title,
  }));
}

export async function claimCase(
  env: Env, actor: Actor, caseId: string, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (!await isOperator(env, actor)) throw new EvaluationError(403, "forbidden", "Esta área es para operadores.");
  const row = await env.DB.prepare(`
    SELECT * FROM evaluation_case WHERE id = ? AND ${activeOperator}
  `).bind(caseId, actor.userId).first<CaseRow>();
  if (!row) throw missing();
  return commitCaseCommand(env, {
    access: { audience: "evaluator", case: row, actor },
    key,
    input: {},
    action: "evaluation.claimed",
    expectedVersion,
    claimUnassigned: true,
    changes: { evaluator_user_id: actor.userId },
  });
}
