import { expect, test } from "@playwright/test";
import { fixtureAccounts, fixturePassword, loginAs } from "./fixtures";

test("la portada enlaza al acceso y al formulario de registro", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Mi cuenta" }).click();
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  await expect(page.getByLabel("Contraseña", { exact: true })).toHaveAttribute("autocomplete", "current-password");

  await page.getByRole("link", { name: "Crear cuenta" }).click();
  await expect(page.getByRole("heading", { name: "Crear cuenta" })).toBeVisible();
  await expect(page.getByLabel("Correo electrónico")).toBeVisible();
  await expect(page.getByLabel("Contraseña", { exact: true })).toHaveAttribute("autocomplete", "new-password");
});

test("el registro permite ver las contraseñas y exige que coincidan", async ({ page }) => {
  await page.goto("/cuenta/registro");
  await page.getByLabel("Nombre", { exact: true }).fill("Persona de prueba");
  await page.getByLabel("Correo electrónico").fill(fixtureAccounts.professional.email);
  const password = page.getByLabel("Contraseña", { exact: true });
  const confirmation = page.getByLabel("Confirmar contraseña");
  const toggle = page.getByRole("button", { name: "Mostrar contraseñas" });
  await password.fill(fixturePassword);
  await confirmation.fill(`${fixturePassword}-distinta`);
  await expect(password).toHaveAttribute("type", "password");
  await expect(confirmation).toHaveAttribute("type", "password");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(password).toHaveAttribute("type", "text");
  await expect(confirmation).toHaveAttribute("type", "text");
  await toggle.click();
  await expect(password).toHaveAttribute("type", "password");
  await expect(confirmation).toHaveAttribute("type", "password");

  const submit = page.getByRole("button", { name: "Crear cuenta" });
  await submit.click();
  await expect(confirmation).toHaveAttribute("aria-invalid", "true");
  await expect(confirmation).toHaveAccessibleDescription("Las contraseñas no coinciden.");

  // La cuenta de prueba ya existe, así que este envío comprueba el flujo sin contactar a Resend.
  await password.fill(fixturePassword);
  await confirmation.fill(fixturePassword);
  await submit.click();
  await expect(page).toHaveURL("/cuenta?aviso=revisa-correo");
});

test("un enlace de recuperación inválido devuelve a la pantalla de acceso", async ({ page }) => {
  await page.goto("/api/auth/reset-password/enlace-invalido?callbackURL=%2Fcuenta%2Frestablecer");

  await expect(page).toHaveURL(/\/cuenta\?aviso=enlace-invalido$/);
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("El enlace de recuperación ya no es válido");
  await expect(page.getByRole("link", { name: "Solicitar otro enlace" })).toBeVisible();
});

test("el formulario de recuperación conserva el token al enviarse por navegación", async ({ page }) => {
  const token = crypto.randomUUID();
  await page.goto(`/cuenta/restablecer?token=${token}`);
  const form = page.getByRole("form", { name: "Cambiar contraseña" });
  const action = await form.getAttribute("action");

  expect(action !== null).toBe(true);
  const target = new URL(action ?? "/", page.url());
  expect(target.pathname).toBe("/cuenta/restablecer");
  expect(target.searchParams.get("token") === token).toBe(true);
});

test("el formulario de Google envía el origen de la cuenta y vuelve al acceso si se deniega", async ({ page, request, browserName }) => {
  test.skip(browserName !== "chromium", "Chromium intercepta la redirección de Google mediante DevTools.");
  const devTools = await page.context().newCDPSession(page);
  await devTools.send("Fetch.enable", { patterns: [{ urlPattern: "https://accounts.google.com/*" }] });
  // La interceptación de page.route solo cubre la primera URL de una redirección.
  devTools.on("Fetch.requestPaused", ({ requestId }) => devTools.send("Fetch.fulfillRequest", {
    requestId,
    responseCode: 200,
    responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
    body: Buffer.from("<h1>Autorización de Google interceptada</h1>").toString("base64"),
  }));
  await page.goto("/cuenta");
  const accountURL = page.url();
  const origin = new URL(accountURL).origin;

  const [authorization] = await Promise.all([
    page.waitForResponse((response) => response.url() === accountURL && response.request().method() === "POST"),
    page.getByRole("button", { name: "Continuar con Google" }).click(),
  ]);
  expect(authorization.status()).toBe(302);
  expect(await authorization.request().headerValue("origin")).toBe(origin);
  await expect(page.getByRole("heading", { name: "Autorización de Google interceptada" })).toBeVisible();
  const location = new URL(page.url());
  expect(location.origin).toBe("https://accounts.google.com");
  expect(location.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/callback/google`);

  const denied = await request.get("/api/auth/callback/google?error=access_denied", { maxRedirects: 0 });
  expect(denied.status()).toBe(302);
  const deniedLocation = new URL(denied.headers().location);
  expect(deniedLocation.origin).toBe(origin);
  await page.goto(deniedLocation.href);
  await expect(page.getByRole("status")).toContainText("No pudimos continuar con Google");
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
});

test("el menú móvil de administración y los breadcrumbs permiten volver al resumen", async ({ page }) => {
  await loginAs(page.request, "operator");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/cuenta");
  await expect(page.getByRole("heading", { name: "Mi cuenta" })).toBeVisible();
  await page.getByRole("complementary", { name: "Sesión y preferencias" })
    .getByRole("link", { name: /^Administración/ }).click();
  await expect(page.getByRole("heading", { name: "Administración", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pendientes prioritarios" })).toBeVisible();

  const menu = page.getByRole("button", { name: "Menú", exact: true });
  await menu.click();
  const navigation = page.getByRole("navigation", { name: "Secciones de Administración" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("link", { name: "Verificación de empresas" }).click();
  await expect(page.getByRole("heading", { name: "Verificación de empresas", exact: true })).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("navigation", { name: "Ruta de navegación" })
    .getByRole("link", { name: "Verificación de empresas", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

  await page.getByRole("link", { name: "Volver a Administración" }).click();
  await expect(page).toHaveURL("/admin");
  await page.locator(".editorial-trail").getByRole("link", { name: "Volver a Mi cuenta" }).click();
  await expect(page).toHaveURL("/cuenta");
});

test("la cuenta profesional no puede acceder al resumen de administración", async ({ page }) => {
  await loginAs(page.request, "professional");
  await page.goto("/cuenta");
  await expect(page.getByRole("link", { name: /^Administración/ })).toHaveCount(0);
  const denied = await page.goto("/admin");
  expect(denied?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "Acceso restringido" })).toBeVisible();
});
