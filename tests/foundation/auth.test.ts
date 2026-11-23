import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import authSql from "../../migrations/0001_auth.sql?raw";
import platformSql from "../../migrations/0002_platform.sql?raw";
import { isOperator, readActor } from "../../workers/auth/actor";
import { type AuthMailMessage, createAuth } from "../../workers/auth/auth";

const origin = env.APP_ORIGIN;
it("solo reconoce la sesión de una cuenta verificada y activa, y exige un operador explícito", async () => {
  for (const migration of [authSql, platformSql]) {
    const statements = migration.split(";").map((sql) => sql.trim()).filter(Boolean);
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  }

  const messages: AuthMailMessage[] = [];
  const auth = createAuth(env, createExecutionContext(), async (_env, _ctx, message) => {
    messages.push(message);
  });
  const email = "persona@example.test";
  const password = "verificacion-segura-de-prueba";
  const post = (path: string, body: object, headers = new Headers()) => {
    headers.set("Content-Type", "application/json");
    headers.set("Origin", origin);
    return auth.handler(new Request(`${origin}/api/auth${path}`, {
      method: "POST", headers, body: JSON.stringify(body),
    }));
  };
  const sessionHeaders = (response: Response) => new Headers({
    Cookie: response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; "),
  });

  const signup = await post("/sign-up/email", { name: "Persona de prueba", email, password, callbackURL: "/cuenta" });
  expect(signup.status).toBe(200);
  const { user } = await signup.json<{ user: { id: string } }>();
  expect(user.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

  const signIn = (credential = password) => post("/sign-in/email", { email, password: credential });
  expect((await signIn()).status).toBe(403);

  expect(messages[0]).toMatchObject({ to: email, template: "verify-email" });
  expect((await auth.handler(new Request(messages[0].data.url))).status).toBe(302);

  const signedIn = await signIn();
  expect(signedIn.status).toBe(200);
  const headers = sessionHeaders(signedIn);
  const actor = await readActor(env, headers);
  expect(actor).toEqual({ userId: user.id, email });
  if (!actor) throw new Error("Falta la sesión de la cuenta verificada");

  // Una cookie de sesión válida no sustituye el estado de verificación actual.
  await env.DB.prepare('UPDATE user SET "emailVerified" = 0 WHERE id = ?').bind(actor.userId).run();
  await expect(readActor(env, headers)).resolves.toBeNull();
  await env.DB.prepare('UPDATE user SET "emailVerified" = 1 WHERE id = ?').bind(actor.userId).run();

  await expect(isOperator(env, actor)).resolves.toBe(false);
  await env.DB.prepare("INSERT INTO platform_operator (user_id, created_at) VALUES (?, ?)")
    .bind(actor.userId, new Date().toISOString()).run();
  await expect(isOperator(env, actor)).resolves.toBe(true);

  await env.DB.prepare("UPDATE user SET status = 'suspended' WHERE id = ?").bind(actor.userId).run();
  await expect(readActor(env, headers)).resolves.toBeNull();
  await expect(isOperator(env, actor)).resolves.toBe(false);
  await env.DB.prepare("UPDATE user SET status = 'active' WHERE id = ?").bind(actor.userId).run();
  await expect(readActor(env, headers)).resolves.toEqual(actor);

  const recovery = await post("/request-password-reset", { email, redirectTo: "/cuenta/restablecer" });
  expect(recovery.status).toBe(200);
  const resetMessage = messages.find(({ template }) => template === "reset-password");
  expect(resetMessage).toMatchObject({ to: email });
  if (!resetMessage) throw new Error("Falta el correo de recuperación");
  const resetLink = await auth.handler(new Request(resetMessage.data.url));
  const resetLocation = new URL(resetLink.headers.get("Location") ?? origin);
  expect(resetLocation.pathname).toBe("/cuenta/restablecer");
  const token = resetLocation.searchParams.get("token");
  const newPassword = "nueva-contraseña-de-prueba";
  expect((await post("/reset-password", { token, newPassword })).status).toBe(200);
  await expect(readActor(env, headers)).resolves.toBeNull();

  const signedInAfterReset = await signIn(newPassword);
  expect(signedInAfterReset.status).toBe(200);
  const newHeaders = sessionHeaders(signedInAfterReset);
  await expect(readActor(env, newHeaders)).resolves.toEqual(actor);
  expect((await post("/sign-out", {}, new Headers(newHeaders))).status).toBe(200);
  await expect(readActor(env, newHeaders)).resolves.toBeNull();
});
