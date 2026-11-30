import { expect, test } from "@playwright/test";
import { loginAs } from "./fixtures";

test("sirve la portada de ElFrontend en el HTML inicial", async ({ request }) => {
  const response = await request.get("/");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toContain("<title>ElFrontend Talento</title>");
});

test("conserva las cabeceras HTML en HEAD", async ({ request }) => {
  const response = await request.head("/");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toBe("");
});

test("las vistas públicas comparten los márgenes del encabezado", async ({ page }) => {
  for (const width of [1920, 1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/portafolios", "/empresas", "/aportar", "/cuenta", "/evaluaciones/invitacion/caso-inexistente", "/ruta-inexistente"]) {
      await test.step(`${path} a ${width}px`, async () => {
        await page.goto(path);
        const brand = await page.getByRole("link", { name: "ElFrontend Talento, inicio" }).boundingBox();
        const heading = await page.locator("main h1").boundingBox();
        const footer = await page.getByRole("contentinfo").boundingBox();
        expect(Math.abs(heading!.x - brand!.x)).toBeLessThan(1);
        expect(Math.abs(footer!.x - brand!.x)).toBeLessThan(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }
});

test("las vistas con menú aprovechan todo el ancho disponible", async ({ page }) => {
  await loginAs(page.request, "operator");
  for (const width of [1920, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/cuenta", "/perfil", "/admin", "/admin/directorio", "/perfil/evaluaciones"]) {
      await test.step(`${path} a ${width}px`, async () => {
        await page.goto(path);
        const workspace = await page.locator(".editorial-workspace").boundingBox();
        const content = await page.locator(".editorial-content > section").boundingBox();
        const rightPadding = await page.locator(".editorial-content").evaluate((element) =>
          parseFloat(getComputedStyle(element).paddingInlineEnd));
        expect(workspace!.x).toBe(0);
        expect(workspace!.width).toBe(width);
        expect(Math.abs(content!.x + content!.width - (width - rightPadding))).toBeLessThan(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }
});
