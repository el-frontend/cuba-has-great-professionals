import { parse, serialize } from "hono/utils/cookie";
import { prepareMail } from "../../operations/mail.ts";
import type { CandidateOrigin } from "./model.ts";

const minute = 60_000;
const day = 24 * 60 * minute;
const sessionLifetime = day;
export const invitationUsageWindow = day;
const reaccessLifetime = 15 * minute;
const reaccessAttemptsPerIp = 30;
const reaccessAttemptsPerCaseAndEmail = 3;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();
const databaseUtcNow = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
export const evaluationPurpose = "Evaluar el encaje de tu experiencia con esta vacante.";

type InviteRecipient = { origin: CandidateOrigin; email: string; accountLinked?: boolean };
type InviteContext = { companyName: string; jobTitle: string; purpose?: string };

// A response or withdrawal keeps the closure view available to the same person.
const canExchange = `evaluation_case.candidate_origin = 'external'
  AND evaluation_case.candidate_user_id IS NULL AND evaluation_case.candidate_contact_email IS NOT NULL
  AND (evaluation_case.participation IN ('accepted', 'declined', 'withdrawn') OR
    (evaluation_case.participation = 'invited' AND evaluation_case.invitation_expires_at > max(?, ${databaseUtcNow})))`;

export function inviteExpiresAt(at: Date): string {
  return new Date(at.getTime() + 7 * sessionLifetime).toISOString();
}

function tokenSecret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashToken(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

function cookieName(caseId: string): string {
  return `__Secure-ef-evaluation-${caseId}`;
}

export function caseSessionCookie(caseId: string, sessionToken: string, maxAge = sessionLifetime / 1000): string {
  return serialize(cookieName(caseId), sessionToken, {
    path: `/api/evaluaciones/${encodeURIComponent(caseId)}/candidato`,
    maxAge, httpOnly: true, secure: true, sameSite: "Lax",
  });
}

export async function readCaseSession(env: Env, headers: Headers, caseId: string): Promise<string | null> {
  const cookies = headers.get("Cookie");
  if (!cookies || !/^[A-Za-z0-9-]{1,80}$/.test(caseId)) return null;
  const name = cookieName(caseId);
  const value = parse(cookies, name)[name];
  if (!value || !tokenPattern.test(value)) return null;
  const tokenHash = await hashToken(value);
  const session = await env.DB.prepare(`
    SELECT 1 FROM evaluation_candidate_sessions
    WHERE case_id = ? AND token_hash = ? AND revoked_at IS NULL AND expires_at > ?
  `).bind(caseId, tokenHash, new Date().toISOString()).first();
  return session ? tokenHash : null;
}

function inviteLink(env: Env, caseId: string, token?: string): string {
  const id = encodeURIComponent(caseId);
  const path = token ? `/evaluaciones/invitacion/${id}#token=${token}` : `/evaluaciones/${id}`;
  return new URL(path, env.APP_ORIGIN).href;
}

async function readInviteContext(env: Env, caseId: string): Promise<InviteContext | null> {
  return env.DB.prepare(`
    SELECT organization_name AS companyName, json_extract(vacancy_snapshot, '$.title') AS jobTitle
    FROM evaluation_case WHERE id = ?
  `).bind(caseId).first<InviteContext>();
}

export async function prepareInitialInvite(
  env: Env, caseId: string, recipient: InviteRecipient, at: Date, context?: InviteContext, event = "initial",
): Promise<D1PreparedStatement[]> {
  const details = context ?? await readInviteContext(env, caseId);
  const token = recipient.origin === "external" && !recipient.accountLinked ? tokenSecret() : undefined;
  const mail = await prepareMail(env, {
    eventKey: `evaluation-invite:${caseId}:${event}`,
    to: recipient.email,
    template: "evaluation-invite",
    data: {
      url: inviteLink(env, caseId, token), companyName: details?.companyName ?? "",
      jobTitle: details?.jobTitle ?? "", purpose: details?.purpose ?? evaluationPurpose,
    },
  });
  if (!token) return [mail];
  const insert = env.DB.prepare(`
    INSERT INTO evaluation_invitation_tokens (token_hash, case_id, expires_at) VALUES (?, ?, ?)
  `).bind(await hashToken(token), caseId, inviteExpiresAt(at));
  return [insert, mail];
}

export function revokeCaseCredentials(db: D1Database, caseId: string, at: string): D1PreparedStatement[] {
  return [
    db.prepare("UPDATE evaluation_invitation_tokens SET revoked_at = ? WHERE case_id = ? AND revoked_at IS NULL").bind(at, caseId),
    db.prepare("UPDATE evaluation_candidate_sessions SET revoked_at = ? WHERE case_id = ? AND revoked_at IS NULL").bind(at, caseId),
  ];
}

export async function redeemInvite(
  env: Env, caseId: string, token: string, at: Date,
): Promise<{ sessionToken: string; expiresAt: string } | null> {
  if (!tokenPattern.test(token)) return null;
  const sessionToken = tokenSecret();
  const now = at.toISOString();
  const expiresAt = new Date(at.getTime() + sessionLifetime).toISOString();
  const [tokenHash, sessionHash] = await Promise.all([hashToken(token), hashToken(sessionToken)]);
  const [consumed] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE evaluation_invitation_tokens SET consumed_at = ?
      WHERE token_hash = ? AND case_id = ? AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > max(?, ${databaseUtcNow})
        AND EXISTS (SELECT 1 FROM evaluation_case WHERE id = ? AND ${canExchange})
    `).bind(now, tokenHash, caseId, now, caseId, now),
    env.DB.prepare(`
      INSERT INTO evaluation_candidate_sessions (token_hash, case_id, expires_at)
      SELECT ?, ?, ? WHERE changes() = 1
    `).bind(sessionHash, caseId, expiresAt),
    env.DB.prepare(`
      UPDATE evaluation_candidate_sessions SET revoked_at = ?
      WHERE case_id = ? AND token_hash <> ? AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM evaluation_candidate_sessions WHERE token_hash = ?)
    `).bind(now, caseId, sessionHash, sessionHash),
    env.DB.prepare(`
      UPDATE evaluation_invitation_tokens SET revoked_at = ?
      WHERE case_id = ? AND consumed_at IS NULL AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM evaluation_candidate_sessions WHERE token_hash = ?)
    `).bind(now, caseId, sessionHash),
  ]);
  return consumed.meta.changes === 1 ? { sessionToken, expiresAt } : null;
}

async function keyedDigest(secret: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return async (parts: string[]) => hex(await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(parts))));
}

export async function invitationRecipientKey(secret: string, orgId: string, email: string) {
  const sign = await keyedDigest(secret);
  return sign(["evaluation-invitation-recipient", orgId, email.trim().toLowerCase()]);
}

export function purgeInvitationUsage(db: D1Database, at: Date) {
  const cutoff = new Date(at.getTime() - invitationUsageWindow).toISOString();
  return db.prepare("DELETE FROM evaluation_invitation_usage WHERE created_at <= ?").bind(cutoff).run();
}

async function reaccessKeys(secret: string, caseId: string, email: string, ip: string) {
  const sign = await keyedDigest(secret);
  return Promise.all([sign(["evaluation-reaccess-ip", ip]), sign(["evaluation-reaccess-case", caseId, email])]);
}

function limitReaccess(
  db: D1Database, bucket: string, now: string, expiresAt: string, requestId: string, limit: number, requiredBucket?: string,
) {
  const requirement = requiredBucket
    ? "EXISTS (SELECT 1 FROM evaluation_reaccess_limit WHERE bucket_key = ? AND last_request_id = ?)"
    : "1";
  return db.prepare(`
    INSERT INTO evaluation_reaccess_limit (bucket_key, expires_at, attempts, last_request_id)
    SELECT ?, ?, 1, ? WHERE ${requirement}
    ON CONFLICT (bucket_key) DO UPDATE SET
      attempts = CASE WHEN evaluation_reaccess_limit.expires_at <= ? THEN 1 ELSE evaluation_reaccess_limit.attempts + 1 END,
      expires_at = CASE WHEN evaluation_reaccess_limit.expires_at <= ? THEN excluded.expires_at ELSE evaluation_reaccess_limit.expires_at END,
      last_request_id = excluded.last_request_id
    WHERE evaluation_reaccess_limit.expires_at <= ? OR evaluation_reaccess_limit.attempts < ?
  `).bind(bucket, expiresAt, requestId, ...(requiredBucket ? [requiredBucket, requestId] : []), now, now, now, limit);
}

export async function requestReaccess(env: Env, caseId: string, email: string, ip: string, at = new Date()): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  const token = tokenSecret();
  const requestId = crypto.randomUUID();
  const now = at.toISOString();
  const expiresAt = new Date(at.getTime() + reaccessLifetime).toISOString();
  const [tokenHash, [ipKey, caseKey]] = await Promise.all([
    hashToken(token), reaccessKeys(env.BETTER_AUTH_SECRET, caseId, normalizedEmail, ip),
  ]);
  const mail = await prepareMail(env, {
    eventKey: `evaluation-reaccess:${caseId}:${requestId}`,
    to: normalizedEmail,
    template: "evaluation-reaccess",
    data: { url: inviteLink(env, caseId, token) },
  }, { onlyAfterChange: true });

  await env.DB.batch([
    env.DB.prepare(`
      DELETE FROM evaluation_reaccess_limit WHERE bucket_key IN (
        SELECT bucket_key FROM evaluation_reaccess_limit WHERE expires_at <= ? ORDER BY expires_at LIMIT 32
      )
    `).bind(now),
    limitReaccess(env.DB, ipKey, now, expiresAt, requestId, reaccessAttemptsPerIp),
    limitReaccess(env.DB, caseKey, now, expiresAt, requestId, reaccessAttemptsPerCaseAndEmail, ipKey),
    env.DB.prepare(`
      INSERT INTO evaluation_invitation_tokens (token_hash, case_id, expires_at)
      SELECT ?, id, CASE WHEN participation = 'invited' THEN min(invitation_expires_at, ?) ELSE ? END
      FROM evaluation_case WHERE id = ? AND lower(candidate_contact_email) = ? AND ${canExchange}
        AND EXISTS (SELECT 1 FROM evaluation_reaccess_limit WHERE bucket_key = ? AND last_request_id = ?)
    `).bind(tokenHash, expiresAt, expiresAt, caseId, normalizedEmail, now, caseKey, requestId),
    mail,
  ]);
}
