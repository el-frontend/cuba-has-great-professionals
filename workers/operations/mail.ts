export type MailMessage = {
  eventKey: string;
  to: string;
  template: string;
  data: Record<string, string>;
};

const minute = 60_000;
const resendWindow = 24 * 60 * minute;
const lease = 2 * minute;
const requestTimeout = 10_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function renderMail(message: MailMessage) {
  const url = message.data.url;
  if (!url) throw new Error("Missing mail template link");

  switch (message.template) {
    case "verify-email":
      return {
        subject: "Verifica tu correo en ElFrontend Talento",
        text: `Abre este enlace para verificar tu correo en ElFrontend Talento.\n\n${url}`,
      };
    case "reset-password":
      return {
        subject: "Restablece tu contraseña en ElFrontend Talento",
        text: `Abre este enlace para crear una contraseña nueva para tu cuenta.\n\n${url}`,
      };
    case "organization-invite":
      return {
        subject: "Te invitaron a una empresa en ElFrontend Talento",
        text: `Abre este enlace para aceptar la invitación desde tu cuenta de ElFrontend Talento.\n\n${url}`,
      };
    case "contact-message":
      return {
        subject: "Tienes un mensaje en ElFrontend Talento",
        text: `Inicia sesión en ElFrontend Talento para leer el mensaje.\n\n${url}`,
      };
    case "evaluation-invite": {
      const { companyName, jobTitle, purpose } = message.data;
      return {
        subject: "Te invitaron a una evaluación en ElFrontend Talento",
        text: `${companyName} solicitó una evaluación para ${jobTitle}.
${purpose}

Abre el caso para consultar los detalles y decidir si participas.

${url}`,
      };
    }
    case "evaluation-reaccess":
      return {
        subject: "Enlace de acceso a tu evaluación en ElFrontend Talento",
        text: `Abre este enlace para volver a tu evaluación.

${url}`,
      };
    case "evaluation-update":
      return {
        subject: "Hay una actualización en tu evaluación",
        text: `Abre ElFrontend Talento para revisar el estado de la evaluación.

${url}`,
      };
    default:
      throw new Error("Unknown mail template");
  }
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function mailKey(env: Env): Promise<CryptoKey> {
  const key = fromBase64(env.MAIL_ENCRYPTION_KEY);
  if (key.byteLength !== 32) throw new Error("Invalid mail encryption key");
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function encryptionParams(id: string, iv: Uint8Array<ArrayBuffer>): AesGcmParams {
  return { name: "AES-GCM", iv, additionalData: encoder.encode(id) };
}

export async function prepareMail(
  env: Env,
  message: MailMessage,
  options: { onlyAfterChange?: boolean } = {},
): Promise<D1PreparedStatement> {
  const createdAt = new Date();
  // Account links expire after one hour. The invite itself remains usable for seven days.
  const lifetime = message.template === "evaluation-reaccess" ? 14
    : message.template === "organization-invite" || message.template === "evaluation-invite" ? 24 * 60 : 55;
  const expiresAt = new Date(createdAt.getTime() + lifetime * minute);
  const id = crypto.randomUUID();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // Persist the exact Resend request so a retry also survives a change of template or sender.
  const body = { from: env.EMAIL_FROM, to: [message.to], ...renderMail(message) };
  const encrypted = await crypto.subtle.encrypt(
    encryptionParams(id, iv), await mailKey(env), encoder.encode(JSON.stringify(body)),
  );

  return env.DB.prepare(`
    INSERT INTO mail_outbox (id, event_key, ciphertext, iv, created_at, expires_at, available_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE ? = 0 OR changes() > 0
    ON CONFLICT (event_key) DO NOTHING
  `).bind(id, message.eventKey, toBase64(new Uint8Array(encrypted)), toBase64(iv),
    createdAt.toISOString(), expiresAt.toISOString(), createdAt.toISOString(), Number(!!options.onlyAfterChange));
}

type ClaimedMail = {
  id: string;
  ciphertext: string;
  iv: string;
  claim_token: string;
  expires_at: string;
  retry_until: string;
  delivery_uncertain: 0 | 1;
};

async function discardExpiredMail(db: D1Database, now: string) {
  await db.prepare(`
    UPDATE mail_outbox
    SET status = 'failed', ciphertext = NULL, iv = NULL, claim_token = NULL,
        failure_code = CASE WHEN status = 'sending' OR delivery_uncertain = 1
          THEN 'delivery_uncertain' ELSE 'delivery_expired' END
    WHERE status IN ('pending', 'sending')
      AND (expires_at <= ?1 OR retry_until <= ?1)
      AND (status = 'pending' OR available_at <= ?1)
  `).bind(now).run();
}

function claimMail(db: D1Database, now: Date, eventKey: string | null) {
  return db.prepare(`
    UPDATE mail_outbox
    SET status = 'sending', claim_token = ?, available_at = ?,
        retry_until = COALESCE(retry_until, ?),
        delivery_uncertain = CASE WHEN status = 'sending' THEN 1 ELSE delivery_uncertain END
    WHERE id = (
      SELECT id FROM mail_outbox
      WHERE status IN ('pending', 'sending') AND available_at <= ?4
        AND expires_at > ?4 AND (retry_until IS NULL OR retry_until > ?4)
        AND (?5 IS NULL OR event_key = ?5)
      ORDER BY available_at, id LIMIT 1
    )
    RETURNING id, ciphertext, iv, claim_token, expires_at, retry_until, delivery_uncertain
  `).bind(crypto.randomUUID(), new Date(now.getTime() + lease).toISOString(),
    new Date(now.getTime() + resendWindow).toISOString(), now.toISOString(), eventKey).first<ClaimedMail>();
}

type DeliveryResult =
  | { kind: "sent"; providerId: string }
  | { kind: "retry"; uncertain: boolean }
  | { kind: "failed"; reason: string };

function expiredResult(mail: ClaimedMail): DeliveryResult {
  return { kind: "failed", reason: mail.delivery_uncertain ? "delivery_uncertain" : "delivery_expired" };
}

function logResendFailure(mailId: string, details:
  | { stage: "request"; error: "timeout" | "aborted" | "type_error" | "unknown" }
  | { stage: "http" | "response"; status: number },
) {
  console.warn({ event: "mail.resend_failed", mail_id: mailId, ...details });
}

async function deliver(env: Env, mail: ClaimedMail, now: () => number): Promise<DeliveryResult> {
  let body: string;
  try {
    const decrypted = await crypto.subtle.decrypt(
      encryptionParams(mail.id, fromBase64(mail.iv)), await mailKey(env), fromBase64(mail.ciphertext),
    );
    body = decoder.decode(decrypted);
  } catch {
    return { kind: "failed", reason: mail.delivery_uncertain ? "delivery_uncertain" : "invalid_payload" };
  }

  const remaining = Math.min(Date.parse(mail.expires_at), Date.parse(mail.retry_until)) - now();
  if (remaining < 1) return expiredResult(mail);
  let status: number | undefined;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": mail.id,
      },
      body,
      // Keep the Authorization header on the original request and support older Worker runtimes.
      redirect: "manual",
      signal: AbortSignal.timeout(Math.min(requestTimeout, Math.floor(remaining))),
    });
    status = response.status;

    if (response.ok || status === 409) {
      const result = await response.json<{ id?: unknown; name?: unknown }>();
      if (response.ok && typeof result?.id === "string" && result.id.length > 0) {
        return { kind: "sent", providerId: result.id };
      }
      logResendFailure(mail.id, { stage: response.ok ? "response" : "http", status });
      if (result?.name === "invalid_idempotent_request") {
        return { kind: "failed", reason: "delivery_uncertain" };
      }
      return { kind: "retry", uncertain: true };
    }

    await response.body?.cancel();
    logResendFailure(mail.id, { stage: "http", status });
    if (status === 429) return { kind: "retry", uncertain: false };
    if (status === 408 || status >= 500) return { kind: "retry", uncertain: true };
    return { kind: "failed", reason: mail.delivery_uncertain ? "delivery_uncertain" : "provider_rejected" };
  } catch (error) {
    if (status === undefined) {
      const name = error instanceof Error ? error.name : undefined;
      const category = name === "TimeoutError" ? "timeout" : name === "AbortError" ? "aborted"
        : name === "TypeError" ? "type_error" : "unknown";
      logResendFailure(mail.id, { stage: "request", error: category });
    } else {
      logResendFailure(mail.id, { stage: "response", status });
    }
    return { kind: "retry", uncertain: true };
  }
}

async function finishClaim(db: D1Database, mail: ClaimedMail, result: DeliveryResult, now: number): Promise<number> {
  if (result.kind === "retry") {
    await db.prepare(`
      UPDATE mail_outbox
      SET status = 'pending', claim_token = NULL, available_at = ?,
          delivery_uncertain = MAX(delivery_uncertain, ?)
      WHERE id = ? AND claim_token = ?
    `).bind(new Date(now + minute).toISOString(), Number(result.uncertain), mail.id, mail.claim_token).run();
    return 0;
  }

  const { meta } = await db.prepare(`
    UPDATE mail_outbox
    SET status = ?, ciphertext = NULL, iv = NULL, claim_token = NULL,
        provider_id = ?, failure_code = ?
    WHERE id = ? AND claim_token = ?
  `).bind(result.kind, result.kind === "sent" ? result.providerId : null,
    result.kind === "failed" ? result.reason : null, mail.id, mail.claim_token).run();
  return result.kind === "sent" ? meta.changes : 0;
}

async function flushMail(env: Env, start: Date, eventKey: string | null): Promise<number> {
  const started = performance.now();
  const now = () => start.getTime() + Math.floor(performance.now() - started);
  if (eventKey === null) await discardExpiredMail(env.DB, new Date(now()).toISOString());

  let sent = 0;
  const limit = eventKey === null ? 10 : 1;
  for (let i = 0; i < limit; i++) {
    const mail = await claimMail(env.DB, new Date(now()), eventKey);
    if (!mail) break;
    const result = await deliver(env, mail, now);
    sent += await finishClaim(env.DB, mail, result, now());
  }
  return sent;
}

export function dispatchMail(env: Env, now: Date): Promise<number> {
  return flushMail(env, now, null);
}

export async function enqueueMail(env: Env, ctx: Pick<ExecutionContext, "waitUntil">, message: MailMessage): Promise<void> {
  try {
    await (await prepareMail(env, message)).run();
  } catch (error) {
    console.error(JSON.stringify({ event: "mail.persist_failed" }));
    throw error;
  }
  ctx.waitUntil(flushMail(env, new Date(), message.eventKey).catch(() => {
    console.error(JSON.stringify({ event: "mail.dispatch_failed" }));
  }));
}
