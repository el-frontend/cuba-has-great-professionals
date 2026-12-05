import { expect, test } from "@playwright/test";
import { fixtureOrigin, loginAs } from "./fixtures";

test("sirve la portada de Talento Cubano en el HTML inicial", async ({ request }) => {
  const response = await request.get("/");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  const html = await response.text();
  expect(html).toContain("<title>Trabajo remoto desde Cuba | Talento Cubano</title>");
  expect(html).toContain("Cómo encontrar empleo desde Cuba");
  const directory = await request.get("/empresas");
  expect(await directory.text()).toContain("<h1>Empresas que contratan cubanos</h1>");
});

test("publica el sitemap y metadatos SEO en el HTML inicial", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain(`Sitemap: ${fixtureOrigin}/sitemap.xml`);

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  expect(sitemap.headers()["content-type"]).toContain("application/xml");
  const xml = await sitemap.text();
  const descriptions = new Set<string>();
  for (const path of ["/", "/portafolios", "/empresas", "/aportar"]) {
    const url = `${fixtureOrigin}${path}`;
    expect(xml).toContain(`<loc>${url}</loc>`);
    const response = await request.get(`${path}?utm_source=prueba`);
    const head = (await response.text()).split("</head>")[0];
    expect(response.headers()["x-robots-tag"]).toBeUndefined();
    expect(head).toContain(`<link rel="canonical" href="${url}"`);
    expect(head).toContain(`<meta property="og:url" content="${url}"`);
    const description = head.match(/<meta name="description" content="([^"]+)"/);
    expect(description).not.toBeNull();
    descriptions.add(description![1]);
  }
  expect(descriptions.size).toBe(4);

  const login = await request.get("/cuenta");
  expect(login.headers()["x-robots-tag"]).toBe("noindex");
  expect(xml).not.toContain(`${fixtureOrigin}/cuenta`);
  const missing = await request.get("/portafolios/inexistente");
  expect(missing.status()).toBe(404);
  expect(missing.headers()["x-robots-tag"]).toBe("noindex");
});

test("permite rastrear las páginas del directorio y excluye las combinaciones de filtros", async ({ request }) => {
  const paginated = await request.get("/empresas?cursor=primera-ficha&utm_source=prueba");
  expect(await paginated.text()).toContain(`<link rel="canonical" href="${fixtureOrigin}/empresas?cursor=primera-ficha"`);
  const filtered = await request.get("/empresas?countryCode=ES");
  const head = (await filtered.text()).split("</head>")[0];
  expect(head).toContain('<meta name="robots" content="noindex"');
  expect(head).not.toContain('rel="canonical"');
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
        const brand = await page.getByRole("link", { name: "Talento Cubano, inicio" }).boundingBox();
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

test("publica el icono del encabezado y los recursos del manifiesto", async ({ page, request }) => {
  await page.goto("/empresas");
  const brand = page.getByRole("link", { name: "Talento Cubano, inicio" });
  const logo = brand.locator("img");
  await expect(logo).toHaveAttribute("src", "/favicon.svg");
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon.svg");
  await expect(page.locator('link[rel="icon"][type="image/x-icon"]')).toHaveAttribute("href", "/favicon.ico");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/apple-touch-icon.png");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");

  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: "Talento Cubano",
    id: "/", start_url: "/", scope: "/",
    theme_color: await page.locator('meta[name="theme-color"]').getAttribute("content"),
    icons: expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ]),
  });

  const assets = [
    { src: "/favicon.svg", type: "image/svg+xml" },
    { src: "/favicon.ico", type: /image\/(x-icon|vnd\.microsoft\.icon)/ },
    { src: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" },
    ...manifest.icons as { src: string; type: string; sizes: string }[],
  ];
  await Promise.all(assets.map(async ({ src, type, sizes }) => {
    await test.step(src, async () => {
      const asset = await request.get(src);
      expect(asset.ok()).toBe(true);
      expect(asset.headers()["content-type"]).toMatch(type);
      if (sizes) {
        const png = await asset.body();
        expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
      }
    });
  }));
});

test("el pie baja al fondo y deja crecer el contenido de las páginas largas", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/portafolios");
  const footer = page.getByRole("contentinfo");
  const credit = footer.getByText("Talento Cubano", { exact: true });
  const dedication = footer.getByText(/Hecho con amor .*para la comunidad cubana/);
  const measure = () => footer.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const main = document.querySelector("main")!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, mainBottom: main.bottom };
  });

  expect(await measure()).toMatchObject({ bottom: 1000 });
  await expect(credit).toBeVisible();
  await expect(dedication).toBeVisible();
  const left = (await credit.boundingBox())!;
  const right = (await dedication.boundingBox())!;
  expect(right.y).toBe(left.y);
  expect(right.x).toBeGreaterThan(left.x + left.width);

  await loginAs(page.request, "operator");
  await page.goto("/perfil/evaluaciones");
  const workspace = (await page.locator(".editorial-workspace").boundingBox())!;
  const layout = await measure();
  expect(layout.bottom).toBe(1000);
  expect(workspace.y + workspace.height).toBeCloseTo(layout.top, 0);

  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto("/aportar");
  const mobile = await measure();
  expect(mobile.top).toBeGreaterThan(480);
  expect(mobile.top).toBeCloseTo(mobile.mainBottom, 0);
  await footer.scrollIntoViewIfNeeded();
  await expect(dedication).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("la portada superpone el mensaje a la foto y conserva ambas acciones", async ({ page }) => {
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const hero = page.getByRole("region", { name: "Desde Cuba, creando." });
    const title = hero.getByRole("heading", { level: 1 });
    await expect(title).toBeVisible();
    await expect(hero.getByRole("link", { name: "Explorar portafolios" })).toHaveAttribute("href", "/portafolios");
    await expect(hero.getByRole("link", { name: "Publicar mi portafolio" })).toHaveAttribute("href", "/perfil/portafolio");
    const image = hero.locator("img");
    await expect(image).toHaveAttribute("fetchpriority", "high");
    expect(await image.evaluate(async (element) => {
      await (element as HTMLImageElement).decode();
      return element.getBoundingClientRect().right;
    })).toBeCloseTo(width, 0);
    const section = (await hero.boundingBox())!;
    const heading = (await title.boundingBox())!;
    const photo = (await image.boundingBox())!;
    expect(section.width).toBe(width);
    expect(heading.y).toBeGreaterThan(photo.y);
    expect(heading.y + heading.height).toBeLessThan(photo.y + photo.height);
  }
});

test.describe("menú público sin JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });

  test("abre debajo del encabezado y devuelve el foco al cerrarse", async ({ page }) => {
    await page.goto("/PORTAFOLIOS");
    const header = page.getByRole("banner");
    const menu = header.getByRole("button", { name: "Menú principal" });
    const navigation = header.getByRole("navigation", { name: "Navegación principal" });
    await expect(navigation).toBeHidden();
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(navigation).toBeVisible();
    const headerBox = (await header.boundingBox())!;
    const navigationBox = (await navigation.boundingBox())!;
    expect(navigationBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
    await page.keyboard.press("Tab");
    await expect(navigation.getByRole("link", { name: "Portafolios" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(navigation).toBeHidden();
    await expect(menu).toBeFocused();
  });
});
