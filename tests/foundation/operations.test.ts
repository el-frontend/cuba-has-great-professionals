import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import authSql from "../../migrations/0001_auth.sql?raw";
import operationsSql from "../../migrations/0003_operations.sql?raw";
import { createAuth } from "../../workers/auth/auth";
import { auditStatement } from "../../workers/operations/audit";
import { dispatchMail, enqueueMail, prepareMail } from "../../workers/operations/mail";

const mailEnv: Env = { ...env, EMAIL_FROM: "Talento <mail@example.test>" };
const { DB } = mailEnv;
const message = {
  eventKey: "verify:28ad38c9-594b-4840-ab7c-05484dfbfd0b",
  to: "pruebas@example.test",
  template: "verify-email",
  data: { url: "https://example.test/verify?token=fixture" },
};
const providerId = "af220b7e-6f4a-418a-8f44-3df1963388cf";
const afterMinutes = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000);
const deliveryResult = () => Response.json({ id: providerId });
const queued = () => DB.prepare("SELECT * FROM mail_outbox").first();

beforeAll(async () => {
  await DB.batch([authSql, operationsSql].flatMap((migration) => migration.split(";")
    .map((sql) => sql.trim()).filter(Boolean).map((sql) => DB.prepare(sql))));
  await DB.prepare("CREATE TABLE operation_fixture (id TEXT NOT NULL PRIMARY KEY)").run();
});

beforeEach(async () => {
  await DB.batch(["operation_fixture", "audit_event", "mail_outbox"].map((table) =>
    DB.prepare(`DELETE FROM ${table}`),
  ));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("revierte la mutación, su auditoría y el correo si falla el lote", async () => {
  const event = {
    actorId: null, action: "fixture.created", entityType: "fixture",
    entityId: "df53da61-773c-4b17-905a-ca07956a030f", at: new Date().toISOString(),
  };
  const batch = [
    DB.prepare("INSERT INTO operation_fixture (id) VALUES (?)").bind(event.entityId),
    auditStatement(DB, event),
    await prepareMail(mailEnv, message),
  ];
  await expect(DB.batch([...batch, batch[0]])).rejects.toThrow();
  expect(await DB.prepare("SELECT id FROM operation_fixture").first()).toBeNull();
  expect(await DB.prepare("SELECT id FROM audit_event").first()).toBeNull();
  expect(await queued()).toBeNull();

  await DB.batch(batch);
  expect(await DB.prepare("SELECT actor_id, action, entity_type, entity_id, at FROM audit_event").all())
    .toMatchObject({ results: [{
      actor_id: null, action: event.action, entity_type: event.entityType, entity_id: event.entityId, at: event.at,
    }] });
  expect(await queued()).toMatchObject({ event_key: message.eventKey, status: "pending" });
});

it("conserva el primer correo cifrado aunque se vuelva a usar la clave del evento", async () => {
  await DB.batch([
    await prepareMail(mailEnv, message),
    await prepareMail(mailEnv, { ...message, to: "otro@example.test" }),
  ]);
  const { results } = await DB.prepare("SELECT * FROM mail_outbox").all();
  expect(results).toHaveLength(1);
  expect(JSON.stringify(results).includes(message.to)).toBe(false);
  expect(JSON.stringify(results).includes(message.data.url)).toBe(false);

  const sends = vi.fn(async (_url: string, init: RequestInit) => {
    const body: { to: string[]; text: string } = JSON.parse(String(init.body));
    expect(body.to).toEqual([message.to]);
    expect(body.text.includes(message.data.url)).toBe(true);
    return deliveryResult();
  });
  vi.stubGlobal("fetch", sends);
  expect(await dispatchMail(mailEnv, new Date())).toBe(1);
  expect(sends).toHaveBeenCalledTimes(1);
});

it("reintenta un timeout con la misma clave y el mismo cuerpo de envío", async () => {
  const bodies = new Map<string, string>();
  const sends = vi.fn(async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    expect(request.redirect).toBe("manual");
    const key = request.headers.get("Idempotency-Key");
    if (!key) throw new Error("Falta la clave de idempotencia");
    const body = String(init.body);
    if (!bodies.has(key)) {
      bodies.set(key, body);
      throw new DOMException("Timeout simulado", "TimeoutError");
    }
    expect(body === bodies.get(key)).toBe(true);
    return deliveryResult();
  });
  vi.stubGlobal("fetch", sends);
  await (await prepareMail(mailEnv, message)).run();
  const now = new Date();
  expect(await dispatchMail(mailEnv, now)).toBe(0);
  expect(await queued()).toMatchObject({ status: "pending" });
  const updatedEnv = { ...mailEnv, EMAIL_FROM: "Actualizado <mail@example.test>" };
  expect(await dispatchMail(updatedEnv, afterMinutes(now, 2))).toBe(1);
  expect(sends).toHaveBeenCalledTimes(2);
  expect(bodies.size).toBe(1);
  expect(await queued()).toMatchObject({ status: "sent", provider_id: providerId, ciphertext: null, iv: null });
});

it.each([
  { result: new DOMException("fixture con datos privados", "TimeoutError"), expected: { stage: "request", error: "timeout" } },
  { result: new Response("fixture con datos privados", { status: 503 }), expected: { stage: "http", status: 503 } },
  { result: new Response("fixture con datos privados", { status: 200 }), expected: { stage: "response", status: 200 } },
])("distingue fallos de Resend sin registrar datos del correo ($expected.stage)", async ({ result, expected }) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => {
    if (result instanceof DOMException) throw result;
    return result;
  });
  await (await prepareMail(mailEnv, message)).run();
  const row = await queued();

  expect(await dispatchMail(mailEnv, new Date())).toBe(0);
  expect(await queued()).toMatchObject({ status: "pending", delivery_uncertain: 1 });
  expect(log.mock.calls).toEqual([[{ event: "mail.resend_failed", mail_id: row?.id, ...expected }]]);
});

it("permite una sola entrega simultánea mientras el reclamo está activo", async () => {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let deliver!: (value: Response) => void;
  const delivery = new Promise<Response>((resolve) => { deliver = resolve; });
  const sends = vi.fn(() => {
    entered();
    return delivery;
  });
  vi.stubGlobal("fetch", sends);
  await (await prepareMail(mailEnv, message)).run();
  const now = new Date();
  const first = dispatchMail(mailEnv, now);
  await started;
  expect(await dispatchMail(mailEnv, now)).toBe(0);
  deliver(deliveryResult());
  expect(await first).toBe(1);
  expect(sends).toHaveBeenCalledTimes(1);
});

it("reclama un envío vencido sin dejar que su primer proceso sobrescriba el resultado", async () => {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let deliver!: (value: Response) => void;
  const delivery = new Promise<Response>((resolve) => { deliver = resolve; });
  const sends = vi.fn().mockImplementationOnce(() => {
    entered();
    return delivery;
  }).mockImplementationOnce(async () => deliveryResult());
  vi.stubGlobal("fetch", sends);
  await (await prepareMail(mailEnv, message)).run();
  const now = new Date();
  const first = dispatchMail(mailEnv, now);
  await started;
  expect(await dispatchMail(mailEnv, afterMinutes(now, 3))).toBe(1);
  deliver(Response.json({ id: "proveedor-reclamo-anterior" }));
  expect(await first).toBe(0);
  expect(sends).toHaveBeenCalledTimes(2);
  const keys = sends.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[0] === keys[1]).toBe(true);
  expect(await queued()).toMatchObject({ status: "sent", provider_id: providerId });
});

it("marca un timeout sin confirmar al vencer la ventana desde el primer intento", async () => {
  const sends = vi.fn(async () => { throw new DOMException("Timeout simulado", "TimeoutError"); });
  vi.stubGlobal("fetch", sends);
  await (await prepareMail(mailEnv, message)).run();
  const now = new Date();
  // Extiende solo el vencimiento del correo para aislar el límite del proveedor.
  await DB.prepare("UPDATE mail_outbox SET expires_at = ?")
    .bind(afterMinutes(now, 48 * 60).toISOString()).run();
  expect(await dispatchMail(mailEnv, now)).toBe(0);
  expect(await dispatchMail(mailEnv, afterMinutes(now, 60))).toBe(0);
  expect(await dispatchMail(mailEnv, afterMinutes(now, 24 * 60 + 1))).toBe(0);
  expect(sends).toHaveBeenCalledTimes(2);
  expect(await queued()).toMatchObject({ status: "failed", failure_code: "delivery_uncertain", ciphertext: null, iv: null });
});

it("elimina la carga vencida sin enviar ni reponer el mismo evento", async () => {
  const sends = vi.fn();
  vi.stubGlobal("fetch", sends);
  await (await prepareMail(mailEnv, message)).run();
  const now = new Date();
  await DB.prepare("UPDATE mail_outbox SET expires_at = ?").bind(now.toISOString()).run();
  expect(await dispatchMail(mailEnv, now)).toBe(0);
  await (await prepareMail(mailEnv, message)).run();
  expect(await queued()).toMatchObject({ status: "failed", failure_code: "delivery_expired", ciphertext: null, iv: null });
  expect(sends).toHaveBeenCalledTimes(0);
});

it("registra un fallo de inserción en la cola sin agendar ni enviar el correo", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const sends = vi.fn();
  const waitUntil = vi.fn();
  vi.stubGlobal("fetch", sends);
  await DB.prepare(`
    CREATE TRIGGER reject_mail_fixture BEFORE INSERT ON mail_outbox
    BEGIN
      SELECT RAISE(ABORT, 'fixture insert rejected');
    END
  `).run();

  try {
    await expect(enqueueMail(mailEnv, { waitUntil }, message)).rejects.toThrow("fixture insert rejected");
    expect(await queued()).toBeNull();
    expect(waitUntil).not.toHaveBeenCalled();
    expect(sends).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([[JSON.stringify({ event: "mail.persist_failed" })]]);
  } finally {
    log.mockRestore();
    await DB.prepare("DROP TRIGGER reject_mail_fixture").run();
  }
});

it("despacha los correos de registro y recuperación con enlaces que permiten verificar y restablecer la cuenta", async () => {
  const deliveries: { endpoint: string; from: string; to: string[]; subject: string; text: string; html: string }[] = [];
  const recipient = "verificacion-f03@example.test";
  const sends = vi.fn(async (endpoint: string, init: RequestInit) => {
    deliveries.push({ ...JSON.parse(String(init.body)), endpoint });
    return deliveryResult();
  });
  vi.stubGlobal("fetch", sends);
  const tasks: Promise<unknown>[] = [];
  let queuedAtRegistration: ReturnType<typeof queued> | undefined;
  const auth = createAuth(mailEnv, {
    waitUntil(promise) {
      queuedAtRegistration = queued();
      tasks.push(promise);
    },
  });
  const origin = mailEnv.APP_ORIGIN;
  const post = (path: string, body: object) => auth.handler(new Request(`${origin}/api/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  }));
  const signup = await post("/sign-up/email", {
    name: "Prueba de verificación", email: recipient, password: "fixture-seguro-para-verificar", callbackURL: "/cuenta",
  });
  expect(signup.status).toBe(200);
  expect(await queuedAtRegistration).toMatchObject({ event_key: expect.stringMatching(/^verify-email:/) });
  expect(tasks).toHaveLength(1);
  await Promise.all(tasks);
  expect(sends).toHaveBeenCalledTimes(1);
  expect(await queued()).toMatchObject({ status: "sent", provider_id: providerId, ciphertext: null });
  expect(deliveries[0]).toMatchObject({
    endpoint: "https://api.resend.com/emails", from: "Talento <mail@example.test>", to: [recipient],
    subject: "Verifica tu correo en ElFrontend Talento",
  });
  const verificationLink = deliveries[0].text.split("\n\n")[1];
  expect(deliveries[0].html).toContain('lang="es"');
  expect(deliveries[0].html).toContain("Confirmar mi correo");
  expect(deliveries[0].html).toContain(`href="${verificationLink.replaceAll("&", "&amp;")}"`);
  expect(deliveries[0].text).toContain("caduca en una hora");
  const verificationUrl = new URL(verificationLink);
  expect(verificationUrl.pathname).toBe("/api/auth/verify-email");
  expect((await auth.handler(new Request(verificationUrl))).status).toBe(302);
  expect(await DB.prepare('SELECT "emailVerified" FROM user WHERE email = ?').bind(recipient).first())
    .toMatchObject({ emailVerified: 1 });

  expect((await post("/request-password-reset", { email: recipient, redirectTo: "/cuenta/restablecer" })).status).toBe(200);
  await Promise.all(tasks);
  expect(sends).toHaveBeenCalledTimes(2);
  expect(deliveries[1]).toMatchObject({
    endpoint: "https://api.resend.com/emails", from: "Talento <mail@example.test>", to: [recipient],
    subject: "Restablece tu contraseña en ElFrontend Talento",
  });
  const recoveryLink = deliveries[1].text.split("\n\n")[1];
  expect(deliveries[1].html).toContain("Cambiar mi contraseña");
  expect(deliveries[1].html).toContain(`href="${recoveryLink.replaceAll("&", "&amp;")}"`);
  expect(deliveries[1].text).toContain("tu contraseña seguirá siendo la misma");
  const recoveryUrl = new URL(recoveryLink);
  expect(recoveryUrl.pathname).toMatch(/^\/api\/auth\/reset-password\//);
  const recovery = await auth.handler(new Request(recoveryUrl));
  expect(recovery.status).toBe(302);
  const resetPage = new URL(recovery.headers.get("Location") ?? origin);
  expect(resetPage.pathname).toBe("/cuenta/restablecer");
  const newPassword = "fixture-seguro-para-restablecer";
  expect((await post("/reset-password", { token: resetPage.searchParams.get("token"), newPassword })).status).toBe(200);
  expect((await post("/sign-in/email", { email: recipient, password: newPassword })).status).toBe(200);
});
