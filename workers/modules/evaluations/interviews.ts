import { z } from "zod";
import { prepareMail } from "../../operations/mail.ts";
import { activeOperator, casePermission } from "./access.ts";
import { commitCaseCommand } from "./commands.ts";
import { invalid, missing, type CaseAccess, type CaseRow, type CommandReceipt } from "./model.ts";

const httpsUrl = z.string().trim().max(2048).pipe(z.url({ protocol: /^https$/, normalize: true })).refine((value) => {
  const url = URL.parse(value);
  return url !== null && !url.username && !url.password;
});
const scheduleSchema = z.strictObject({
  startsAt: z.iso.datetime(),
  timeZone: z.string().trim().min(1).max(100),
  meetingUrl: httpsUrl.optional(),
  expectedVersion: z.int().positive(),
});

export type ScheduleInput = z.input<typeof scheduleSchema>;
type Status = "scheduled" | "change_requested" | "completed" | "cancelled";
export type InterviewView = {
  id: string;
  startsAt: string;
  timeZone: string;
  status: Status;
  meetingUrl?: string | null;
  requestedChangeAt: string | null;
  completedAt: string | null;
};

const pending = "status IN ('scheduled', 'change_requested')";
const open = "evaluation_case.case_status = 'open' AND evaluation_case.participation = 'accepted'";
const eligible = `${open} AND EXISTS (
  SELECT 1 FROM evaluation_payment WHERE case_id = evaluation_case.id AND status = 'paid'
)`;
const scheduled = `EXISTS (SELECT 1 FROM evaluation_interview WHERE case_id = evaluation_case.id AND status = 'scheduled')`;

function zoneName(timeZone: string): string {
  if (!/^[A-Za-z]/.test(timeZone)) throw invalid("Selecciona una zona horaria IANA.");
  try {
    return new Intl.DateTimeFormat("es", { timeZone }).resolvedOptions().timeZone;
  } catch {
    throw invalid("Selecciona una zona horaria IANA.");
  }
}

export async function readInterview(env: Env, access: CaseAccess): Promise<{ interview: InterviewView | null } | null> {
  const permission = casePermission(access);
  const mayReadUrl = access.audience !== "company";
  const row = await env.DB.prepare(`
    SELECT appointment.id, appointment.starts_at AS startsAt, appointment.time_zone AS timeZone, appointment.status,
      appointment.requested_change_at AS requestedChangeAt, appointment.completed_at AS completedAt,
      CASE WHEN ? AND ${open} AND appointment.status IN ('scheduled', 'change_requested')
        THEN appointment.meeting_url END AS meetingUrl
    FROM evaluation_case
    LEFT JOIN evaluation_interview appointment ON appointment.case_id = evaluation_case.id
      AND appointment.case_version = (
        SELECT MAX(case_version) FROM evaluation_interview WHERE case_id = evaluation_case.id
      )
    WHERE evaluation_case.id = ? AND (${permission.sql})
  `).bind(Number(mayReadUrl), access.case.id, ...(permission.bindings ?? []))
    .first<InterviewView>();
  if (!row) return null;
  if (!row.id) return { interview: null };
  const { meetingUrl, ...view } = row;
  return { interview: mayReadUrl ? { ...view, meetingUrl } : view };
}

type NoticeAudience = "company" | "candidate" | "evaluator";

async function interviewNotices(env: Env, row: CaseRow, commandId: string, audiences: NoticeAudience[]) {
  return (await Promise.all(audiences.map(async (audience) => {
    let to: string | null = null;
    let path: string;
    if (audience === "candidate") {
      to = row.candidate_contact_email;
      path = row.candidate_user_id ? `/evaluaciones/${row.id}` : `/evaluaciones/invitacion/${row.id}`;
    } else if (audience === "company") {
      to = await env.DB.prepare(`
        SELECT actor.email FROM organization_member member
        JOIN organization org ON org.id = member.org_id
        JOIN "user" actor ON actor.id = member.user_id
        WHERE member.org_id = ? AND member.role = 'owner' AND org.status = 'verified'
          AND actor.emailVerified = 1 AND actor.status = 'active'
      `).bind(row.org_id).first<string>("email");
      path = `/empresas/${row.org_id}/evaluaciones/${row.id}`;
    } else {
      if (row.evaluator_user_id) {
        to = await env.DB.prepare(`SELECT email FROM "user" WHERE id = ? AND ${activeOperator}`)
          .bind(row.evaluator_user_id, row.evaluator_user_id).first<string>("email");
      }
      path = `/operaciones/evaluaciones/${row.id}`;
    }
    return to ? prepareMail(env, {
      eventKey: `evaluation-interview:${commandId}:${audience}`,
      to, template: "evaluation-update", data: { url: new URL(path, env.APP_ORIGIN).toString() },
    }) : null;
  }))).filter((statement) => statement !== null);
}

export async function setInterview(env: Env, access: CaseAccess, input: ScheduleInput, key: string): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") throw missing();
  const parsed = scheduleSchema.safeParse(input);
  if (!parsed.success) throw invalid();
  const { expectedVersion } = parsed.data;
  const startsAt = new Date(parsed.data.startsAt).toISOString();
  const timeZone = zoneName(parsed.data.timeZone);
  const meetingUrl = parsed.data.meetingUrl ?? null;
  const caseId = access.case.id;
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: { startsAt, timeZone, meetingUrl },
    action: "evaluation.interview.scheduled",
    where: {
      sql: `${eligible} AND NOT EXISTS (
        SELECT 1 FROM evaluation_interview WHERE case_id = evaluation_case.id AND status = 'completed'
      )`,
    },
    statements: async ({ at, commandId, nextVersion }) => [
      env.DB.prepare(`
        UPDATE evaluation_interview SET status = 'cancelled', cancelled_at = ?
        WHERE case_id = ? AND ${pending}
      `).bind(at, caseId),
      env.DB.prepare(`
        INSERT INTO evaluation_interview (
          id, case_id, case_version, status, starts_at, time_zone, meeting_url, created_at, scheduled_by
        ) VALUES (?, ?, ?, 'scheduled', ?, ?, ?, ?, ?)
      `).bind(commandId, caseId, nextVersion, startsAt, timeZone, meetingUrl, at, access.actor.userId),
      ...await interviewNotices(env, access.case, commandId, ["candidate", "company"]),
    ],
  });
}

export async function requestInterviewChange(
  env: Env, access: CaseAccess, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "candidate") throw missing();
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: null, action: "evaluation.interview.change_requested",
    where: { sql: `${eligible} AND ${scheduled}` },
    statements: async ({ at, commandId }) => [
      env.DB.prepare(`
        UPDATE evaluation_interview SET status = 'change_requested', requested_change_at = ?
        WHERE case_id = ? AND status = 'scheduled'
      `).bind(at, access.case.id),
      ...await interviewNotices(env, access.case, commandId, ["evaluator"]),
    ],
  });
}

export async function completeInterview(
  env: Env, access: CaseAccess, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "evaluator") throw missing();
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: null, action: "evaluation.interview.completed",
    where: { sql: `${eligible} AND ${scheduled}` },
    statements: ({ at }) => [env.DB.prepare(`
      UPDATE evaluation_interview SET status = 'completed', completed_at = ?
      WHERE case_id = ? AND status = 'scheduled'
    `).bind(at, access.case.id)],
  });
}

export async function withdrawParticipation(
  env: Env, access: CaseAccess, expectedVersion: number, key: string,
): Promise<CommandReceipt> {
  if (access.audience !== "candidate") throw missing();
  return commitCaseCommand(env, {
    access, expectedVersion, key, input: null, action: "evaluation.participation.withdrawn",
    where: { sql: open }, changes: { participation: "withdrawn" },
    statements: ({ commandId }) => interviewNotices(env, access.case, commandId, ["company", "evaluator"]),
  });
}
