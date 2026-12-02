import { expect, test } from "@playwright/test";
import { fixtureOrigin, loginAs } from "./fixtures";

test("permite filtrar el directorio y abrir una ficha desde móvil", async ({ browser, page, request }) => {
  await loginAs(request, "operator");
  const companyName = `Firma móvil ${crypto.randomUUID().slice(0, 8)}`;
  const created = await request.post("/api/admin/directory/companies", {
    headers: { Origin: fixtureOrigin },
    data: {
      name: companyName, countryCode: "ES", sector: "Tecnología",
      siteUrl: "https://example.test", careersUrl: "https://example.test/empleo",
      modalities: [{
        kind: "remote_cuba", basis: "prior_hire", sourcePublic: true,
        sourceUrl: "https://example.test/referencia", reviewedAt: new Date().toISOString().slice(0, 10),
      }],
    },
  });
  expect(created.status()).toBe(201);
  const { id, revision, status: expectedStatus, statusVersion } = await created.json();
  const approval = await request.post(`/api/admin/directory/companies/${id}/references`, {
    headers: { Origin: fixtureOrigin }, data: { revision, kind: "remote_cuba", verified: true },
  });
  expect(approval.status()).toBe(204);
  const published = await request.post(`/api/admin/directory/companies/${id}/status`, {
    headers: { Origin: fixtureOrigin }, data: { revision, expectedStatus, statusVersion, status: "published" },
  });
  expect(published.status()).toBe(200);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/empresas");
  const country = page.getByRole("combobox", { name: "País de la empresa", exact: true });
  await expect(country).toHaveAttribute("data-slot", "select-trigger");
  await country.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(country).toHaveText("España");
  await expect(country).toBeFocused();
  await page.getByRole("combobox", { name: "Sector", exact: true }).click();
  await page.getByRole("option", { name: "Tecnología", exact: true }).click();
  await page.getByRole("combobox", { name: "Modalidad", exact: true }).click();
  await page.getByRole("option", { name: "Remoto desde Cuba", exact: true }).click();
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(page).toHaveURL(/countryCode=ES&sector=Tecnolog%C3%ADa&kind=remote_cuba/);
  // El formulario navega a un documento nuevo y al hidratarse cambia el tamaño de los selectores.
  await expect(country).toHaveAttribute("data-slot", "select-trigger");
  await page.getByRole("link", { name: "Quitar filtros" }).click();
  await expect(page).toHaveURL("/empresas");
  for (const [name, value] of [["País de la empresa", "Todos los países"], ["Sector", "Todos los sectores"], ["Modalidad", "Todas las modalidades"]]) {
    await expect(page.getByRole("combobox", { name, exact: true })).toHaveText(value);
  }
  await page.getByRole("link", { name: companyName, exact: true }).click();
  await expect(page.getByRole("heading", { name: companyName })).toBeVisible();
  await expect(page.getByText("Antecedente de contratación")).toBeVisible();
  await expect(page.getByRole("link", { name: "Empleo oficial" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

  const withoutScripts = await browser.newContext({ baseURL: fixtureOrigin, javaScriptEnabled: false });
  try {
    const fallback = await withoutScripts.newPage();
    await fallback.goto("/empresas");
    await fallback.getByLabel("País de la empresa").selectOption("ES");
    await fallback.getByRole("button", { name: "Aplicar filtros" }).click();
    await expect(fallback).toHaveURL(/countryCode=ES/);
    await expect(fallback.getByRole("link", { name: companyName, exact: true })).toBeVisible();
  } finally {
    await withoutScripts.close();
  }
});

test("puede reintentar un aporte conservando el borrador sin el correo", async ({ page }) => {
  await page.goto("/aportar", { waitUntil: "networkidle" });
  await page.getByLabel("Empresa").fill("Firma para revisar");
  await page.getByLabel("Explicación").fill("Cuenta con un equipo remoto.");
  await page.getByLabel("Correo de seguimiento").fill("privado@example.test");
  const key = await page.locator("[name=submissionId]").inputValue();

  await page.route("**/api/directory/contributions", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Enviar aporte" }).click();
  await expect(page.getByRole("alert")).toContainText("Vuelve a intentarlo");
  await page.reload();
  await expect(page.getByLabel("Empresa")).toHaveValue("Firma para revisar");
  await expect(page.getByLabel("Explicación")).toHaveValue("Cuenta con un equipo remoto.");
  await expect(page.getByLabel("Correo de seguimiento")).toHaveValue("");
  await expect(page.locator("[name=submissionId]")).toHaveValue(key);
  await page.getByRole("button", { name: "Enviar aporte" }).click();
  await expect(page.getByRole("status")).toContainText("Recibimos tu aporte");
});

test("permite revisar un aporte y publicar o archivar su ficha", async ({ page, request }) => {
  const result = await request.post("/api/directory/contributions", {
    headers: { Origin: fixtureOrigin },
    data: {
      submissionId: crypto.randomUUID(), companyName: "Firma de moderación", kind: "remote_cuba",
      sourceUrl: "https://example.test/referencia-confidencial",
    },
  });
  expect(result.status()).toBe(202);
  await loginAs(page.request, "operator");
  await page.goto("/admin/directorio");
  const editor = page.getByRole("form", { name: "Crear borrador de ficha" });
  await editor.getByLabel("Nombre de la empresa").fill("Firma de moderación");
  await editor.getByLabel("País (código de dos letras)").fill("ES");
  await editor.getByLabel("Sector").fill("Diseño");
  await editor.getByLabel("Sitio oficial").fill("https://example.test");
  const remote = editor.getByRole("group", { name: "Remoto desde Cuba" });
  await remote.getByLabel("Incluir esta modalidad").check();
  await remote.getByLabel("Enlace de la fuente").fill("https://example.test/referencia-confidencial");
  await remote.getByLabel("Fecha de revisión").fill(new Date().toISOString().slice(0, 10));
  await remote.getByLabel("Resumen revisado para fuente confidencial").fill("Disponibilidad confirmada por el equipo editorial.");
  await editor.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByRole("status")).toHaveText("Guardaste el borrador de la ficha.");

  const contribution = page.getByRole("article", { name: "Firma de moderación" });
  await contribution.getByRole("link", { name: "Revisar aporte" }).click();
  const decision = page.getByRole("form", { name: "Decisión sobre Firma de moderación" });
  const resolution = decision.getByRole("combobox", { name: "Decisión", exact: true });
  await expect(resolution).toHaveAttribute("aria-required", "true");
  await decision.getByRole("button", { name: "Guardar decisión" }).click();
  await expect(resolution).toBeFocused();
  await resolution.click();
  await page.getByRole("option", { name: "Aprobar e incorporar al borrador", exact: true }).click();
  await decision.getByRole("combobox", { name: "Ficha para incorporar el aporte" }).click();
  await page.getByRole("option", { name: /^Firma de moderación/ }).click();
  await decision.getByRole("checkbox", { name: "Comprobé la fuente y la afirmación de la modalidad en el borrador elegido." }).check();
  await decision.getByRole("button", { name: "Guardar decisión" }).click();
  await expect(page.getByRole("status")).toHaveText("Guardaste la decisión sobre el aporte.");

  await page.getByRole("button", { name: "Publicar revisión guardada" }).click();
  await expect(page.getByRole("status")).toHaveText("Publicaste la revisión de la ficha.");
  const publicPath = await page.getByRole("link", { name: "Abrir ficha pública" }).getAttribute("href");
  expect(publicPath).toBeTruthy();
  const publicPage = await request.get(publicPath!);
  expect(publicPage.status()).toBe(200);
  const publicHtml = await publicPage.text();
  expect(publicHtml).toContain(`<link rel="canonical" href="${fixtureOrigin}${publicPath}"`);
  expect(publicHtml).toContain('<meta name="description" content="Firma de moderación');
  expect(publicHtml).not.toContain("referencia-confidencial");
  expect(publicHtml).toContain("Disponibilidad confirmada por el equipo editorial.");
  const sitemapEntry = `<loc>${fixtureOrigin}${publicPath}</loc>`;
  expect(await (await request.get("/sitemap.xml")).text()).toContain(sitemapEntry);

  await page.getByLabel("Motivo del retiro").fill("La referencia dejó de estar vigente");
  await page.getByRole("button", { name: "Archivar ficha" }).click();
  await expect(page.getByRole("status")).toHaveText("Archivaste la ficha.");
  expect((await request.get(publicPath!)).status()).toBe(404);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain(sitemapEntry);
});

test("separa los cambios de un aporte que el servidor ya recibió", async ({ page, request }) => {
  await page.goto("/aportar", { waitUntil: "networkidle" });
  const submissionId = await page.locator("[name=submissionId]").inputValue();
  const before = await request.post("/api/directory/contributions", {
    headers: { Origin: fixtureOrigin },
    data: { submissionId, kind: "remote_cuba", companyName: "Firma recibida", explanation: "Referencia original" },
  });
  expect(before.status()).toBe(202);
  await page.getByLabel("Empresa").fill("Firma recibida");
  await page.getByLabel("Explicación").fill("Referencia corregida");
  await page.getByRole("button", { name: "Enviar aporte" }).click();
  await expect(page.getByRole("alert")).toContainText("Prepara un aporte nuevo");
  await page.getByRole("button", { name: "Preparar un aporte nuevo" }).click();
  await expect(page.locator("[name=submissionId]")).not.toHaveValue(submissionId);
  await expect(page.getByLabel("Explicación")).toHaveValue("Referencia corregida");
  await page.getByRole("button", { name: "Enviar aporte" }).click();
  await expect(page.getByRole("status")).toContainText("Recibimos tu aporte");
});
