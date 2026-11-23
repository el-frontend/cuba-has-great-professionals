import { z } from "zod";
import { isOperator, type Actor } from "../../auth/actor.ts";
import { prepareMail } from "../../operations/mail.ts";
import {
  companyMembership, readCompanyAccessByUser, verifiedCompanyMembership,
  type CompanyAccess, type CompanyStatus,
} from "../companies/access.ts";
import { readActiveVacancy } from "../companies/vacancies.ts";
import { readProfileContactTarget } from "../profiles/profiles.ts";

const dailyLimit = 10;
const notificationWindow = 15 * 60_000;
const publicSuspensionReason = "Suspensión por revisión de un reporte de contacto.";
const id = z.string().trim().min(1).max(128);
const requestId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const text = z.string().trim().min(1).max(4000).refine((value) =>
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) && Array.from(value).length <= 2000,
);
const startSchema = z.strictObject({ profileId: id, vacancyId: id.optional(), body: text, requestId });
const replySchema = z.strictObject({ body: text, requestId });
const reportSchema = z.strictObject({ reason: text });
const reviewSchema = z.strictObject({ action: z.enum(["resolve", "suspend"]), reason: text });

export type StartThreadInput = z.input<typeof startSchema>;
export type Participant = { kind: "company"; orgId: string; userId: string } | { kind: "professional"; userId: string };
export type ThreadSummary = {
  id: string;
  orgId: string;
  organizationName: string;
  organizationStatus: CompanyStatus;
  profileId: string;
  professionalName: string;
  vacancyId: string | null;
  status: "open" | "closed";
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
};
export type Message = { id: string; author: Participant["kind"]; body: string; createdAt: number };
export type ContactReport = {
  id: string;
  threadId: string;
  orgId: string;
  organizationName: string;
  reason: string;
  status: "pending" | "resolved" | "suspended";
  createdAt: number;
  reviewReason: string | null;
  reviewedAt: number | null;
};
type ReportReceipt = Omit<ContactReport, "reviewReason">;
type ReplyThread = ThreadSummary & {
  recipientId: string | null;
  recipientEmail: string | null;
  lastNoticeAt: number | null;
};

export class ContactError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 429, readonly code: string, message: string) {
    super(message);
  }
}

const invalid = () => new ContactError(400, "invalid_input", "Revisa los datos. El texto debe tener entre 1 y 2000 caracteres.");
const missing = () => new ContactError(404, "not_found", "No encontramos este recurso.");
const unverified = () => new ContactError(403, "organization_unverified", "La organización debe estar verificada para enviar mensajes.");
const forbidden = () => new ContactError(403, "forbidden", "Se requiere acceso de operación.");
const closed = () => new ContactError(409, "thread_closed", "Este contacto está cerrado.");
const duplicate = () => new ContactError(409, "thread_exists", "Ya existe un contacto entre esta organización y el profesional.");
const conflict = () => new ContactError(409, "request_conflict", "El identificador ya se utilizó con otros datos.");

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw invalid();
  return result.data;
}

const threadColumns = `t.id, t.org_id AS orgId, t.organization_name AS organizationName, o.status AS organizationStatus,
  t.profile_id AS profileId, t.professional_name AS professionalName, t.vacancy_id AS vacancyId,
  CASE WHEN t.closed_at IS NULL THEN 'open' ELSE 'closed' END AS status,
  t.created_at AS createdAt, t.updated_at AS updatedAt, t.closed_at AS closedAt`;
const threadTables = `contact_thread t JOIN organization o ON o.id = t.org_id
  JOIN professional_profile p ON p.id = t.profile_id JOIN "user" u ON u.id = p.user_id`;
const activeProfessional = `p.removal_id IS NULL AND u.status = 'active' AND u."emailVerified" = 1`;
const messageColumns = `m.id, m.author, m.body, m.created_at AS createdAt`;
const reportColumns = `r.id, r.thread_id AS threadId, t.org_id AS orgId, t.organization_name AS organizationName,
  r.reason, r.status, r.created_at AS createdAt, r.reviewed_at AS reviewedAt`;
const operatorReportColumns = `${reportColumns}, r.review_reason AS reviewReason`;
const operatorPermission = (userId: string) => `EXISTS (
  SELECT 1 FROM platform_operator op JOIN "user" actor ON actor.id = op.user_id
  WHERE op.user_id = ${userId} AND actor."emailVerified" = 1 AND actor.status = 'active'
)`;

function participantPermission(participant: Participant, userId: string, orgId: string) {
  return participant.kind === "company"
    ? `t.org_id = ${orgId} AND ${companyMembership("t.org_id", userId)}`
    : `${orgId} IS NULL AND p.user_id = ${userId}`;
}

function participantOrg(participant: Participant) {
  return participant.kind === "company" ? participant.orgId : null;
}

async function requireCompanyMember(env: Env, orgId: string, userId: string, requireVerified = false) {
  const access = await readCompanyAccessByUser(env, userId, orgId);
  if (!access) throw missing();
  if (requireVerified && access.status !== "verified") throw unverified();
}

async function requireOperator(env: Env, actor: Actor) {
  if (!(await isOperator(env, actor))) throw forbidden();
}

function auditAfterChange(env: Env, actorId: string, action: string, entity: "contact_thread" | "contact_report", entityId: string, now: Date) {
  return env.DB.prepare(`
    INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
    SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1
  `).bind(crypto.randomUUID(), actorId, action, entity, entityId, now.toISOString());
}

function prepareContactMail(env: Env, messageId: string, to: string, path: string) {
  return prepareMail(env, {
    eventKey: `contact-message:${messageId}`,
    to,
    template: "contact-message",
    data: { url: new URL(path, env.APP_ORIGIN).href },
  }, { onlyAfterChange: true });
}

export async function listThreads(env: Env, participant: Participant): Promise<ThreadSummary[]> {
  if (participant.kind === "company") await requireCompanyMember(env, participant.orgId, participant.userId);
  const { results } = await env.DB.prepare(`
    SELECT ${threadColumns} FROM ${threadTables}
    WHERE ${activeProfessional} AND ${participantPermission(participant, "?1", "?2")}
    ORDER BY t.updated_at DESC, t.id
  `).bind(participant.userId, participantOrg(participant)).all<ThreadSummary>();
  return results;
}

function requireThread(env: Env, participant: Participant, threadId: string) {
  const allowed = participantPermission(participant, "?2", "?3");
  return env.DB.prepare(`
    SELECT ${threadColumns} FROM ${threadTables}
    WHERE t.id = ?1 AND ${activeProfessional} AND ${allowed}
  `).bind(threadId, participant.userId, participantOrg(participant));
}

export async function readThread(env: Env, participant: Participant, threadId: string): Promise<{ thread: ThreadSummary; messages: Message[] }> {
  const allowed = participantPermission(participant, "?2", "?3");
  const [summary, messages] = await env.DB.batch([
    requireThread(env, participant, threadId),
    env.DB.prepare(`
      SELECT ${messageColumns} FROM contact_message m JOIN (${threadTables}) ON t.id = m.thread_id
      WHERE t.id = ?1 AND ${activeProfessional} AND ${allowed}
      ORDER BY m.sequence
    `).bind(threadId, participant.userId, participantOrg(participant)),
  ]);
  const thread = summary.results[0] as ThreadSummary | undefined;
  if (!thread) throw missing();
  return { thread, messages: messages.results as Message[] };
}

async function replayStart(env: Env, access: CompanyAccess, input: StartThreadInput): Promise<ThreadSummary | null> {
  const record = await env.DB.prepare(`
    SELECT ${threadColumns}, m.body AS initialBody FROM ${threadTables}
    JOIN contact_message m ON m.thread_id = t.id AND m.author = 'company' AND m.request_id = t.start_request_id
    WHERE t.org_id = ?1 AND t.start_request_id = ?2 AND ${activeProfessional}
      AND ${verifiedCompanyMembership("t.org_id", "?3")}
  `).bind(access.orgId, input.requestId, access.userId).first<ThreadSummary & { initialBody: string }>();
  if (!record) return null;
  const { initialBody, ...thread } = record;
  if (thread.profileId !== input.profileId || thread.vacancyId !== (input.vacancyId ?? null) || initialBody !== input.body) throw conflict();
  return thread;
}

async function assertStartTarget(env: Env, access: CompanyAccess, input: StartThreadInput) {
  const [target, vacancy] = await Promise.all([
    readProfileContactTarget(env, input.profileId),
    input.vacancyId ? readActiveVacancy(env, access.orgId, input.vacancyId) : null,
  ]);
  if (!target || (input.vacancyId && !vacancy)) throw missing();
  return target;
}

export async function startThread(env: Env, access: CompanyAccess, input: StartThreadInput, now = new Date()): Promise<ThreadSummary> {
  const fields = parse(startSchema, input);
  await requireCompanyMember(env, access.orgId, access.userId, true);
  const replay = await replayStart(env, access, fields);
  if (replay) return replay;
  const target = await assertStartTarget(env, access, fields);
  const threadId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const day = now.toISOString().slice(0, 10);
  const at = now.getTime();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO contact_thread (id, org_id, profile_id, vacancy_id, organization_name, professional_name,
        start_request_id, created_at, updated_at, last_professional_notice_at)
      SELECT ?1, o.id, p.id, ?4, o.name, json_extract(p.data_json, '$.displayName'), ?5, ?6, ?6, ?6
      FROM organization o JOIN searchable_profile_fields s ON s.profile_id = ?3
      JOIN professional_profile p ON p.id = s.profile_id JOIN "user" u ON u.id = p.user_id
      WHERE o.id = ?2 AND p.contact_allowed = 1 AND u.id = ?7 AND u.email = ?8
        AND ${verifiedCompanyMembership("o.id", "?9")}
        AND (?4 IS NULL OR EXISTS (SELECT 1 FROM vacancy WHERE id = ?4 AND org_id = o.id AND status = 'active'))
        AND COALESCE((SELECT started FROM contact_daily_usage WHERE org_id = o.id AND day = ?10), 0) < ?11
      ON CONFLICT DO NOTHING
    `).bind(threadId, access.orgId, fields.profileId, fields.vacancyId ?? null, fields.requestId, at,
      target.userId, target.email, access.userId, day, dailyLimit),
    env.DB.prepare(`
      INSERT INTO contact_message (id, thread_id, author, request_id, body, created_at)
      SELECT ?, ?, 'company', ?, ?, ? WHERE changes() = 1
    `).bind(messageId, threadId, fields.requestId, fields.body, at),
    await prepareContactMail(env, messageId, target.email, `/perfil/contactos/${threadId}`),
    env.DB.prepare(`
      INSERT INTO contact_daily_usage (org_id, day, started)
      SELECT ?, ?, 1 WHERE EXISTS (SELECT 1 FROM contact_message WHERE id = ?)
      ON CONFLICT (org_id, day) DO UPDATE SET started = started + 1
    `).bind(access.orgId, day, messageId),
    auditAfterChange(env, access.userId, "contact.started", "contact_thread", threadId, now),
  ]);
  if (inserted.meta.changes === 1) {
    const participant: Participant = { kind: "company", orgId: access.orgId, userId: access.userId };
    const thread = await requireThread(env, participant, threadId).first<ThreadSummary>();
    if (!thread) throw missing();
    return thread;
  }

  await requireCompanyMember(env, access.orgId, access.userId, true);
  const concurrentReplay = await replayStart(env, access, fields);
  if (concurrentReplay) return concurrentReplay;
  const existing = await env.DB.prepare(`
    SELECT t.id FROM ${threadTables}
    WHERE t.org_id = ?1 AND t.profile_id = ?2 AND ${activeProfessional}
      AND ${verifiedCompanyMembership("t.org_id", "?3")}
  `).bind(access.orgId, fields.profileId, access.userId).first();
  if (existing) throw duplicate();
  await assertStartTarget(env, access, fields);
  const usage = await env.DB.prepare(`
    SELECT started FROM contact_daily_usage WHERE org_id = ? AND day = ?
  `).bind(access.orgId, day).first<number>("started");
  if ((usage ?? 0) >= dailyLimit) throw new ContactError(429, "contact_limit", "La organización alcanzó el límite de diez contactos nuevos por día.");
  throw conflict();
}

function noticeColumn(participant: Participant): string {
  return participant.kind === "company" ? "last_professional_notice_at" : "last_company_notice_at";
}

function threadForReply(env: Env, participant: Participant, threadId: string) {
  const allowed = participantPermission(participant, "?2", "?3");
  const recipient = participant.kind === "company" ? "u" : "recipient";
  const owner = participant.kind === "company" ? "" : `
    LEFT JOIN organization_member m ON m.org_id = t.org_id AND m.role = 'owner'
    LEFT JOIN "user" recipient ON recipient.id = m.user_id
      AND recipient.status = 'active' AND recipient."emailVerified" = 1
  `;
  return env.DB.prepare(`
    SELECT ${threadColumns}, ${recipient}.id AS recipientId, ${recipient}.email AS recipientEmail,
      t.${noticeColumn(participant)} AS lastNoticeAt
    FROM ${threadTables} ${owner}
    WHERE t.id = ?1 AND ${activeProfessional} AND ${allowed}
  `).bind(threadId, participant.userId, participantOrg(participant)).first<ReplyThread>();
}

async function prepareReplyNotice(env: Env, participant: Participant, thread: ReplyThread, messageId: string, at: number) {
  const { id: threadId, orgId, recipientId, recipientEmail, lastNoticeAt } = thread;
  const cutoff = at - notificationWindow;
  if (!recipientId || !recipientEmail || (lastNoticeAt !== null && lastNoticeAt > cutoff)) return [];

  const column = noticeColumn(participant);
  const path = participant.kind === "company"
    ? `/perfil/contactos/${threadId}` : `/organizaciones/${orgId}/contactos/${threadId}`;
  const recipientStillAuthorized = participant.kind === "company"
    ? `EXISTS (SELECT 1 FROM professional_profile p JOIN "user" u ON u.id = p.user_id
        WHERE p.id = contact_thread.profile_id AND u.id = ?5 AND u.email = ?6 AND ${activeProfessional})`
    : `EXISTS (SELECT 1 FROM "user" recipient WHERE recipient.id = ?5 AND recipient.email = ?6
        AND ${companyMembership("contact_thread.org_id", "recipient.id", { owner: true, verified: true })})`;
  return [
    env.DB.prepare(`
      UPDATE contact_thread SET ${column} = ?1
      WHERE id = ?2 AND (${column} IS NULL OR ${column} <= ?3)
        AND EXISTS (SELECT 1 FROM contact_message WHERE id = ?4 AND thread_id = contact_thread.id)
        AND ${recipientStillAuthorized}
    `).bind(at, threadId, cutoff, messageId, recipientId, recipientEmail),
    await prepareContactMail(env, messageId, recipientEmail, path),
  ];
}

async function replayReply(env: Env, participant: Participant, threadId: string, input: z.output<typeof replySchema>): Promise<Message | null> {
  const allowed = participantPermission(participant, "?4", "?5");
  const record = await env.DB.prepare(`
    SELECT ${messageColumns}, (m.author = 'company' AND m.request_id = t.start_request_id) AS initial
    FROM contact_message m JOIN (${threadTables}) ON t.id = m.thread_id
    WHERE t.id = ?1 AND m.author = ?2 AND m.request_id = ?3 AND ${activeProfessional}
      AND ${allowed}
  `).bind(threadId, participant.kind, input.requestId, participant.userId, participantOrg(participant))
    .first<Message & { initial: number }>();
  if (!record) return null;
  const { initial, ...message } = record;
  if (initial || message.body !== input.body) throw conflict();
  return message;
}

export async function replyToThread(env: Env, participant: Participant, threadId: string, input: unknown, now = new Date()): Promise<Message> {
  const fields = parse(replySchema, input);
  const thread = await threadForReply(env, participant, threadId);
  if (!thread) throw missing();
  const replay = await replayReply(env, participant, threadId, fields);
  if (replay) return replay;
  if (thread.status === "closed") throw closed();
  if (thread.organizationStatus !== "verified") throw unverified();

  const messageId = crypto.randomUUID();
  const allowed = participantPermission(participant, "?7", "?8");
  const at = now.getTime();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO contact_message (id, thread_id, author, request_id, body, created_at)
      SELECT ?1, t.id, ?3, ?4, ?5, ?6 FROM ${threadTables}
      WHERE t.id = ?2 AND ${activeProfessional} AND ${allowed}
        AND t.closed_at IS NULL AND o.status = 'verified'
      ON CONFLICT (thread_id, author, request_id) DO NOTHING
    `).bind(messageId, threadId, participant.kind, fields.requestId, fields.body, at,
      participant.userId, participantOrg(participant)),
    ...await prepareReplyNotice(env, participant, thread, messageId, at),
    env.DB.prepare(`
      UPDATE contact_thread SET updated_at = MAX(updated_at, ?)
      WHERE id = ? AND EXISTS (SELECT 1 FROM contact_message WHERE id = ?)
    `).bind(at, threadId, messageId),
    auditAfterChange(env, participant.userId, `contact.replied.${participant.kind}`, "contact_thread", threadId, now),
  ]);
  if (inserted.meta.changes === 1) return { id: messageId, author: participant.kind, body: fields.body, createdAt: at };
  const current = await threadForReply(env, participant, threadId);
  if (!current) throw missing();
  const concurrentReplay = await replayReply(env, participant, threadId, fields);
  if (concurrentReplay) return concurrentReplay;
  if (current.status === "closed") throw closed();
  if (current.organizationStatus !== "verified") throw unverified();
  throw conflict();
}

const ownedThread = (threadId: string, userId: string) => `
  SELECT t.id FROM ${threadTables}
  WHERE t.id = ${threadId} AND p.user_id = ${userId} AND ${activeProfessional}
`;

function cancelPendingCompanyNotices(env: Env, threadId: string, userId: string) {
  return env.DB.prepare(`
    UPDATE mail_outbox SET status = 'failed', ciphertext = NULL, iv = NULL, claim_token = NULL,
      failure_code = CASE WHEN status = 'sending' OR delivery_uncertain = 1 THEN 'delivery_uncertain' ELSE 'contact_closed' END,
      delivery_uncertain = MAX(delivery_uncertain, status = 'sending')
    WHERE status IN ('pending', 'sending') AND event_key IN (
      SELECT 'contact-message:' || m.id FROM contact_message m
      WHERE m.author = 'company' AND m.thread_id = (${ownedThread("?1", "?2")})
    )
  `).bind(threadId, userId);
}

export async function closeThread(env: Env, participant: Participant, threadId: string, now = new Date()): Promise<ThreadSummary> {
  if (participant.kind !== "professional") throw missing();
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE contact_thread SET closed_at = ?1, updated_at = MAX(updated_at, ?1)
      WHERE closed_at IS NULL AND id = (${ownedThread("?2", "?3")})
    `).bind(now.getTime(), threadId, participant.userId),
    auditAfterChange(env, participant.userId, "contact.closed", "contact_thread", threadId, now),
    cancelPendingCompanyNotices(env, threadId, participant.userId),
  ]);
  const thread = await requireThread(env, participant, threadId).first<ThreadSummary>();
  if (!thread) throw missing();
  return thread;
}

export async function reportThread(env: Env, participant: Participant, threadId: string, input: unknown, now = new Date()): Promise<ReportReceipt> {
  if (participant.kind !== "professional") throw missing();
  const { reason } = parse(reportSchema, input);
  const reportId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO contact_report (id, thread_id, reason, created_at)
      SELECT ?1, eligible.id, ?2, ?3 FROM (${ownedThread("?4", "?5")}) eligible WHERE true
      ON CONFLICT (thread_id) DO NOTHING
    `).bind(reportId, reason, now.getTime(), threadId, participant.userId),
    auditAfterChange(env, participant.userId, "contact.reported", "contact_report", reportId, now),
    env.DB.prepare(`
      UPDATE contact_thread SET closed_at = ?1, updated_at = MAX(updated_at, ?1)
      WHERE id = ?2 AND closed_at IS NULL AND changes() = 1
    `).bind(now.getTime(), threadId),
    cancelPendingCompanyNotices(env, threadId, participant.userId),
  ]);
  const report = await env.DB.prepare(`
    SELECT ${reportColumns} FROM contact_report r JOIN (${threadTables}) ON t.id = r.thread_id
    WHERE r.thread_id = ? AND p.user_id = ? AND ${activeProfessional}
  `).bind(threadId, participant.userId).first<ReportReceipt>();
  if (!report) throw missing();
  if (report.reason !== reason) throw conflict();
  return report;
}

export async function listReports(env: Env, actor: Actor): Promise<ContactReport[]> {
  await requireOperator(env, actor);
  const { results } = await env.DB.prepare(`
    SELECT ${operatorReportColumns} FROM contact_report r JOIN contact_thread t ON t.id = r.thread_id
    WHERE ${operatorPermission("?")} ORDER BY (r.status <> 'pending'), r.created_at DESC, r.id
  `).bind(actor.userId).all<ContactReport>();
  return results;
}

function reportForOperator(env: Env, userId: string, reportId: string) {
  return env.DB.prepare(`
    SELECT ${operatorReportColumns} FROM contact_report r JOIN contact_thread t ON t.id = r.thread_id
    WHERE r.id = ? AND ${operatorPermission("?")}
  `).bind(reportId, userId);
}

export async function readReport(env: Env, actor: Actor, reportId: string): Promise<{ report: ContactReport; messages: Message[] }> {
  await requireOperator(env, actor);
  const [metadata, messages] = await env.DB.batch([
    reportForOperator(env, actor.userId, reportId),
    env.DB.prepare(`
      SELECT ${messageColumns} FROM contact_message m JOIN contact_report r ON r.thread_id = m.thread_id
      WHERE r.id = ? AND ${operatorPermission("?")} ORDER BY m.sequence
    `).bind(reportId, actor.userId),
  ]);
  const report = metadata.results[0] as ContactReport | undefined;
  if (!report) throw missing();
  return { report, messages: messages.results as Message[] };
}

export async function reviewReport(env: Env, actor: Actor, reportId: string, input: unknown, now = new Date()): Promise<ContactReport> {
  await requireOperator(env, actor);
  const { action, reason } = parse(reviewSchema, input);
  const status = action === "suspend" ? "suspended" : "resolved";
  const auditId = crypto.randomUUID();
  const at = now.toISOString();
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE contact_report SET status = ?1, review_reason = ?2, reviewed_at = ?3, reviewed_by = ?4
      WHERE id = ?5 AND status = 'pending' AND ${operatorPermission("?4")}
    `).bind(status, reason, now.getTime(), actor.userId, reportId),
    auditAfterChange(env, actor.userId, `contact.report.${status}`, "contact_report", reportId, now),
    env.DB.prepare(`
      UPDATE organization SET status = 'suspended', review_reason = ?1, reviewed_at = ?2, reviewed_by = ?3,
        revision = revision + 1, updated_at = ?2
      WHERE id = (SELECT t.org_id FROM contact_report r JOIN contact_thread t ON t.id = r.thread_id WHERE r.id = ?4)
        AND ?5 = 'suspended' AND status <> 'suspended' AND changes() = 1
    `).bind(publicSuspensionReason, at, actor.userId, reportId, status),
    env.DB.prepare(`
      INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
      SELECT ?, ?, 'organization.suspended', 'organization', t.org_id, ?
      FROM contact_report r JOIN contact_thread t ON t.id = r.thread_id WHERE r.id = ? AND changes() = 1
    `).bind(auditId, actor.userId, at, reportId),
    env.DB.prepare(`
      INSERT INTO organization_review (audit_id, org_id, revision, status, reason, directory_id)
      SELECT ?1, o.id, o.revision, o.status, o.review_reason, o.directory_id
      FROM audit_event a JOIN organization o ON o.id = a.entity_id WHERE a.id = ?1 AND changes() = 1
    `).bind(auditId),
  ]);
  await requireOperator(env, actor);
  const report = await reportForOperator(env, actor.userId, reportId).first<ContactReport>();
  if (!report) throw missing();
  if (report.status !== status || report.reviewReason !== reason) {
    throw new ContactError(409, "report_reviewed", "Este reporte ya tiene una resolución.");
  }
  return report;
}
