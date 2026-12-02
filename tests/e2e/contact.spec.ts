import { expect, test } from "@playwright/test";
import { fixtureOrigin, loginAs } from "./fixtures";

test("la empresa encuentra un portafolio y el profesional responde y cierra el contacto", async ({ browser, page, request }) => {
  await loginAs(page.request, "employer");
  await loginAs(request, "operator");
  const professional = await browser.newContext({ baseURL: fixtureOrigin });
  await loginAs(professional.request, "search-talent");
  const origin = { Origin: fixtureOrigin };
  const project = {
    id: crypto.randomUUID(), name: "Biblioteca Faro", url: "https://example.test/faro",
    contribution: "Diseñó el buscador y el catálogo.", technologies: ["React", "TypeScript"], outcome: "",
  };
  const published = await professional.request.put("/api/me/profile", {
    headers: origin,
    data: {
      revision: 0, expectedProfileId: null, displayName: "Ana Lago", primaryRole: "Frontend",
      level: "senior", skills: ["React", "TypeScript"], visibility: "visible", contactAllowed: true,
      shareProjects: true, projects: [project],
    },
  });
  expect(published.ok()).toBeTruthy();
  const { profile: initial } = await published.json();
  const editor = await professional.newPage();
  await editor.goto("/perfil");
  const cv = editor.getByRole("region", { name: "Currículum" });
  const cvFile = cv.getByLabel("Archivo PDF");
  await expect(cvFile).toBeEnabled();
  await cvFile.setInputFiles({
    name: "ana-lago.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 currículum de prueba"),
  });
  await cv.getByRole("button", { name: "Guardar CV" }).click();
  await expect(cv.getByRole("status")).toContainText("CV guardado");
  const evidence = await request.post(`/api/admin/profiles/${initial.id}/evidence`, {
    headers: origin,
    data: { field: "projects", projectId: project.id, value: project.url, scope: "Revisión de autoría", profileRevision: initial.revision },
  });
  expect(evidence.ok()).toBeTruthy();
  const { id: evidenceId } = await evidence.json();
  const consent = await professional.request.put(`/api/me/profile/evidence/${evidenceId}/consent`, {
    headers: origin, data: { consent: true },
  });
  expect(consent.ok()).toBeTruthy();

  await page.goto("/organizaciones", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Mis organizaciones" })).toBeVisible();
  await page.getByLabel("Nombre de la empresa").fill("Estudio Brisa");
  await page.getByLabel("Dominio").fill("brisa.example.test");
  await page.getByLabel("País (código de dos letras)").fill("ES");
  await page.getByLabel("Correo empresarial").fill("equipo@brisa.example.test");
  await page.getByRole("button", { name: "Solicitar verificación" }).click();
  await expect(page.getByText("Pendiente de verificación", { exact: true })).toBeVisible();
  const orgPath = new URL(page.url()).pathname;
  const orgId = orgPath.split("/").at(-1);
  expect(orgPath).toMatch(/^\/organizaciones\/[^/]+$/);
  const cvPath = `/api/empresas/${orgId}/talento/${initial.id}/cv`;
  expect((await page.request.get(cvPath)).status()).toBe(403);
  const verify = await request.patch(`/api/operaciones/empresas/${orgId}/estado`, {
    headers: origin, data: { status: "verified", reason: "Prueba de verificación", revision: 0 },
  });
  expect(verify.ok()).toBeTruthy();
  expect((await page.request.get(cvPath)).status()).toBe(404);
  await cv.getByRole("button", { name: "Compartir CV con empresas verificadas" }).click();
  await expect(cv.getByRole("status")).toContainText("El CV está compartido");
  expect((await request.get(cvPath)).status()).toBe(404);
  await page.reload();
  await page.getByRole("link", { name: "Explorar portafolios" }).click();
  await expect(page.getByRole("heading", { name: "Conoce su trabajo." })).toBeVisible();

  const level = page.getByRole("combobox", { name: "Nivel" });
  await expect(level).toHaveAttribute("data-slot", "select-trigger");
  await level.click();
  await page.getByRole("option", { name: "Senior" }).click();
  await page.getByLabel("Puesto o tecnología").fill("Reac");
  await page.getByRole("option", { name: "React", exact: true }).click();
  await page.getByRole("button", { name: "Buscar perfiles" }).click();
  await expect(page).toHaveURL(/level=senior/);
  await expect(page).toHaveURL(/q=React/);
  await expect(page.getByRole("heading", { name: "Biblioteca Faro" })).toBeVisible();
  await page.getByRole("button", { name: "Guardar a Ana Lago" }).click();
  await expect(page.getByRole("button", { name: "Guardar a Ana Lago" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Guardados" }).click();
  await expect(page.getByRole("heading", { name: "Biblioteca Faro" })).toBeVisible();
  await page.getByRole("link", { name: "Ver perfil de Ana Lago" }).click();
  const profile = page.getByRole("dialog", { name: "Ana Lago" });
  await expect(profile).toBeVisible();
  await expect(profile.getByRole("link", { name: "Biblioteca Faro" })).toBeVisible();
  await expect(profile.getByText("Revisado por Talento Cubano", { exact: true })).toBeVisible();
  await expect(profile.getByRole("link", { name: "Descargar CV (PDF)" })).toHaveAttribute("href", cvPath);
  const download = await page.request.get(cvPath);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-disposition"]).toContain("attachment");
  expect(download.headers()["cache-control"]).toBe("private, no-store");
  expect((await download.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await cv.getByRole("button", { name: "Dejar de compartir CV" }).click();
  await expect(cv.getByRole("status")).toContainText("El CV volvió a ser privado");
  expect((await page.request.get(cvPath)).status()).toBe(404);
  await cv.getByRole("button", { name: "Compartir CV con empresas verificadas" }).click();
  await expect(cv.getByRole("status")).toContainText("El CV está compartido");
  await profile.getByRole("link", { name: "Contactar" }).click();
  await page.getByLabel("Mensaje", { exact: true }).fill("Tenemos un puesto remoto de frontend.");
  await page.getByRole("button", { name: "Enviar mensaje" }).click();
  await expect(page.getByText("Tenemos un puesto remoto de frontend.", { exact: true })).toBeVisible();

  const inbox = await professional.newPage();
  await inbox.goto("/perfil/contactos");
  await inbox.getByRole("link", { name: "Estudio Brisa" }).click();
  await expect(inbox.getByText("Tenemos un puesto remoto de frontend.", { exact: true })).toBeVisible();
  await inbox.getByLabel("Tu respuesta").fill("Me interesa conocer los detalles.");
  await inbox.getByRole("button", { name: "Enviar respuesta" }).click();
  await expect(inbox.getByText("Me interesa conocer los detalles.", { exact: true })).toBeVisible();
  await inbox.getByRole("button", { name: "Cerrar conversación" }).click();
  await expect(inbox.getByText("La conversación está cerrada. Puedes consultar el historial.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Me interesa conocer los detalles.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar respuesta" })).toHaveCount(0);
  const { profile: current } = await (await professional.request.get("/api/me/profile")).json();
  const paused = await professional.request.put("/api/me/profile", {
    headers: origin,
    data: { expectedProfileId: current.id, revision: current.revision, visibility: "paused" },
  });
  expect(paused.ok()).toBeTruthy();
  expect((await page.request.get(cvPath)).status()).toBe(404);
  await page.goto(`${orgPath}/talento?vista=guardados`);
  await expect(page.getByRole("heading", { name: "Todavía no hay perfiles guardados" })).toBeVisible();
  await professional.close();
});
