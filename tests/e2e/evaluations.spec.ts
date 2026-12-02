import { createDecipheriv } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { fixtureOrigin, loginAs } from "./fixtures.ts";

const origin = { Origin: fixtureOrigin };
const requiredCriterion = "Revisar consultas en SQL";
const customQuestion = "¿Cómo comprobarías la calidad de los datos?";
const companyPath = (orgId: string) => `/organizaciones/${orgId}/evaluaciones`;
const companyApi = (orgId: string) => `/api/empresas/${orgId}/evaluaciones`;
const operatorApi = (caseId: string) => `/api/operaciones/evaluaciones/${caseId}`;
const candidateApi = (caseId: string) => `/api/evaluaciones/${caseId}/candidato`;

type Receipt = { caseId: string; commandId: string; version: number };

async function json<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${new URL(response.url()).pathname} (${response.status()})`).toBeTruthy();
  return response.json() as Promise<T>;
}

function post(request: APIRequestContext, path: string, data: object) {
  return request.post(path, { headers: origin, data });
}

async function chooseOption(page: Page, label: string, value: string) {
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  await expect(trigger).toHaveAttribute("data-slot", "select-trigger");
  await trigger.click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

function expectStatus(page: Page, status: string) {
  return expect(page.getByRole("status").filter({ hasText: status })).toBeVisible();
}

async function companyAndVacancy(employer: APIRequestContext, operator: APIRequestContext, suffix: string) {
  const domain = `evaluaciones-${suffix}-${crypto.randomUUID().slice(0, 8)}.example.test`;
  const companyName = `Estudio Evaluación ${suffix}`;
  const { organization } = await json<{ organization: { id: string; revision: number } }>(await post(employer, "/api/empresas", {
    name: companyName, domain, countryCode: "ES", contactEmail: `equipo@${domain}`,
  }));
  await json(await operator.patch(`/api/operaciones/empresas/${organization.id}/estado`, {
    headers: origin, data: { status: "verified", reason: "Dominio verificado", revision: organization.revision },
  }));
  const vacancyTitle = `Ingeniera de datos ${suffix}`;
  const { vacancy } = await json<{ vacancy: { id: string } }>(await post(employer, `/api/empresas/${organization.id}/vacantes`, {
    status: "active", title: vacancyTitle, level: "senior", responsibilities: "Revisar los indicadores de datos.",
    required: [requiredCriterion], preferred: [], language: "es", overlapHours: 4, budgetMinMinor: 100_000,
    budgetMaxMinor: 180_000, currency: "USD", modality: "remote_cuba",
  }));
  return { orgId: organization.id, vacancyId: vacancy.id, companyName, vacancyTitle };
}

async function readLocalInvitation(localStateDirectory: string, caseId: string, template = "evaluation-invite") {
  // The fixture Worker uses a fresh D1 directory and a test-only encryption key.
  const { DatabaseSync } = await import("node:sqlite");
  const directory = join(localStateDirectory, "v3", "d1", "miniflare-D1DatabaseObject");
  const entries = await readdir(directory);
  const database = entries.find((entry) => entry.endsWith(".sqlite"));
  if (!database) throw new Error("No se encontró la base D1 temporal de Playwright");
  const db = new DatabaseSync(join(directory, database), { readOnly: true });
  try {
    const mail = db.prepare(`
      SELECT id, iv, ciphertext FROM mail_outbox WHERE instr(event_key, ?) = 1 ORDER BY created_at DESC LIMIT 1
    `).get(`${template}:${caseId}:`) as { id: string; iv: string; ciphertext: string } | undefined;
    if (!mail) throw new Error("No se encontró el correo de invitación cifrado");
    const ciphertext = Buffer.from(mail.ciphertext, "base64");
    const decrypt = createDecipheriv("aes-256-gcm", Buffer.alloc(32), Buffer.from(mail.iv, "base64"));
    decrypt.setAAD(Buffer.from(mail.id));
    decrypt.setAuthTag(ciphertext.subarray(-16));
    const body = JSON.parse(Buffer.concat([decrypt.update(ciphertext.subarray(0, -16)), decrypt.final()]).toString("utf8")) as { to: string[]; text: string };
    const link = body.text.split("\n").find((line) => line.startsWith(`${fixtureOrigin}/evaluaciones/invitacion/`));
    if (!link) throw new Error("El correo no contiene el acceso a la invitación");
    return { url: new URL(link), recipients: body.to, text: body.text };
  } finally {
    db.close();
  }
}

async function acceptWithNetworkRetry(page: Page, caseId: string) {
  const submittedKeys: (string | undefined)[] = [];
  let first: Receipt | undefined;
  const path = `${candidateApi(caseId)}/respuesta`;
  await page.route((url) => url.pathname === path, async (route) => {
    submittedKeys.push(route.request().headers()["idempotency-key"]);
    if (submittedKeys.length > 1) return route.continue();
    const response = await route.fetch({ headers: await route.request().allHeaders() });
    if (response.ok()) first = await response.json() as Receipt;
    await route.abort("failed");
  });
  const accept = page.getByRole("button", { name: "Acepto participar" });
  await accept.click();
  await expect.poll(() => first?.caseId).toBe(caseId);
  await expect(page.getByRole("alert")).toContainText("No recibimos confirmación");
  await expect(accept).toBeEnabled();
  const [retry] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === path),
    accept.click(),
  ]);
  expect(retry.ok()).toBe(true);
  expect(await retry.json()).toEqual(first);
  expect(submittedKeys[0]).toBeTruthy();
  expect(submittedKeys).toEqual([submittedKeys[0], submittedKeys[0]]);
}

test("una empresa solicita la evaluación desde un portafolio y la candidata responde desde su cuenta", async ({ page, browser, request }) => {
  await loginAs(page.request, "employer");
  await loginAs(request, "operator");
  const candidate = await browser.newContext({ baseURL: fixtureOrigin });
  await loginAs(candidate.request, "evaluation-talent");
  const { profile } = await json<{ profile: { id: string } }>(await candidate.request.put("/api/me/profile", {
    headers: origin,
    data: { revision: 0, expectedProfileId: null, displayName: "Clara Lago", primaryRole: "Ingeniera de datos",
      level: "senior", skills: ["SQL"], visibility: "visible", contactAllowed: true },
  }));
  const { orgId, companyName, vacancyTitle } = await companyAndVacancy(page.request, request, "Registrada");
  await page.goto(`/organizaciones/${orgId}/talento?perfil=${profile.id}`, { waitUntil: "networkidle" });
  await page.getByRole("dialog", { name: "Clara Lago" }).getByRole("link", { name: "Solicitar evaluación" }).click();
  await expect(page.getByRole("form", { name: "Datos de la solicitud" }).getByText("Clara Lago", { exact: true })).toBeVisible();
  await chooseOption(page, "Vacante activa", vacancyTitle);
  await page.getByLabel("¿Qué quieres que comprobemos?").fill(customQuestion);
  await page.getByRole("button", { name: "Solicitar evaluación" }).click();
  await expect(page).toHaveURL(new RegExp(`/organizaciones/${orgId}/evaluaciones/[^/?]+$`));
  const caseId = new URL(page.url()).pathname.split("/").at(-1)!;
  await expectStatus(page, "Consentimiento pendiente");
  const { invitations } = await json<{ invitations: { id: string }[] }>(await candidate.request.get("/api/evaluaciones/candidato"));
  expect(invitations).toContainEqual(expect.objectContaining({ id: caseId }));

  const inbox = await candidate.newPage();
  await inbox.goto("/perfil/evaluaciones");
  await inbox.getByRole("link", { name: "Abrir evaluación" }).click();
  await expect(inbox).toHaveURL(`${fixtureOrigin}/evaluaciones/${caseId}`);
  await expect(inbox.getByRole("heading", { name: "Tu evaluación" })).toBeVisible();
  await expect(inbox.getByText(companyName, { exact: false }).first()).toBeVisible();
  await expect(inbox.getByText(vacancyTitle, { exact: false }).first()).toBeVisible();
  await inbox.getByRole("button", { name: "Acepto participar" }).click();
  await expectStatus(inbox, "Participación confirmada");
  await page.reload();
  await expectStatus(page, "Participación confirmada");
  expect((await request.get(candidateApi(caseId))).status()).toBe(404);

  const operator = await browser.newContext({ baseURL: fixtureOrigin, javaScriptEnabled: false });
  await loginAs(operator.request, "operator");
  const operatorPage = await operator.newPage();
  await operatorPage.goto(`/operaciones/evaluaciones/${caseId}`);
  await operatorPage.getByRole("button", { name: "Tomar caso" }).click();
  await expect(operatorPage.getByRole("heading", { name: "Propuesta y alcance" })).toBeVisible();
  await operator.close();
  await candidate.close();
});

test("el invitado recupera un envío, coordina la entrevista y la empresa recibe el informe", async ({ page, browser, request }, testInfo) => {
  test.setTimeout(90_000);
  await loginAs(page.request, "employer");
  const operator = await browser.newContext({ baseURL: fixtureOrigin });
  await loginAs(operator.request, "operator");
  const { orgId, vacancyId, companyName, vacancyTitle } = await companyAndVacancy(page.request, operator.request, "Externa");
  const email = `invitada-${crypto.randomUUID()}@example.test`;
  await page.goto(`${companyPath(orgId)}?nueva=1&vacante=${vacancyId}`);
  await page.getByLabel("Correo del candidato").fill(email);
  await page.getByLabel("Nombre (opcional)").fill("Marisol Lago");
  await page.getByLabel("¿Qué quieres que comprobemos?").fill(customQuestion);
  await page.getByRole("button", { name: "Solicitar evaluación" }).click();
  await expect(page).toHaveURL(new RegExp(`/organizaciones/${orgId}/evaluaciones/[^/?]+$`));
  const caseId = new URL(page.url()).pathname.split("/").at(-1)!;
  const companyCase = `${companyApi(orgId)}/${caseId}`;
  const evaluatorCase = operatorApi(caseId);
  const guestCase = candidateApi(caseId);

  const localStateDirectory = String(testInfo.config.metadata.localStateDirectory);
  const mail = await readLocalInvitation(localStateDirectory, caseId);
  expect(mail.recipients).toEqual([email]);
  expect(mail.text).toContain(companyName);
  expect(mail.text).toContain(vacancyTitle);
  expect(mail.url.search).toBe("");
  expect(mail.url.hash).toMatch(/^#token=[A-Za-z0-9_-]{43}$/);
  for (const method of ["GET", "HEAD"]) {
    const scanner = await request.fetch(mail.url.pathname, { method });
    expect(scanner.status()).toBe(200);
    expect(scanner.headers()["referrer-policy"]).toBe("no-referrer");
  }

  const guest = await browser.newContext({ baseURL: fixtureOrigin });
  const candidate = await guest.newPage();
  const externalOrigins = new Set<string>();
  candidate.on("request", (request) => {
    const source = new URL(request.url()).origin;
    if (source !== fixtureOrigin) externalOrigins.add(source);
  });
  await candidate.goto(mail.url.href);
  await candidate.getByRole("button", { name: "Confirmar acceso" }).click();
  await expect(candidate).toHaveURL(`${fixtureOrigin}/evaluaciones/${caseId}`);
  await expect(candidate.getByRole("heading", { name: "Tu evaluación" })).toBeVisible();
  expect([...externalOrigins]).toEqual([]);
  const cookies = await guest.cookies();
  expect(cookies).toContainEqual(expect.objectContaining({ path: guestCase, secure: true, httpOnly: true, sameSite: "Lax" }));
  expect((await guest.request.get("/api/me/profile")).status()).toBe(401);
  expect((await request.get(guestCase)).status()).toBe(404);
  await acceptWithNetworkRetry(candidate, caseId);
  await expectStatus(candidate, "Participación confirmada");

  const evidence = Buffer.from("%PDF-1.7\nExperiencia privada para la evaluación.\n%%EOF\n");
  await candidate.getByLabel("Documento PDF", { exact: true }).setInputFiles({ name: "experiencia.pdf", mimeType: "application/pdf", buffer: evidence });
  const [upload] = await Promise.all([
    candidate.waitForResponse((response) => new URL(response.url()).pathname === `${guestCase}/materiales` && response.request().method() === "POST"),
    candidate.getByRole("button", { name: "Compartir evidencia" }).click(),
  ]);
  expect(upload.status()).toBe(201);
  const { id: materialId } = await upload.json() as { id: string };
  const [download] = await Promise.all([
    candidate.waitForEvent("download"), candidate.getByRole("link", { name: "experiencia.pdf" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("experiencia.pdf");
  expect(await readFile(await download.path())).toEqual(evidence);
  expect((await page.request.get(`${guestCase}/materiales/${materialId}`)).status()).toBe(404);

  const evaluator = await operator.newPage();
  const evaluatorView = `/operaciones/evaluaciones/${caseId}`;
  const failedHydrationPaths: string[] = [];
  for (const browserPage of [page, evaluator]) {
    browserPage.on("pageerror", (error) => {
      if (error.message.includes("Hydration failed")) failedHydrationPaths.push(new URL(browserPage.url()).pathname);
    });
  }
  await evaluator.goto(evaluatorView);
  await evaluator.getByRole("button", { name: "Tomar caso" }).click();
  await expect(evaluator.getByRole("heading", { name: "Propuesta y alcance" })).toBeVisible();
  expect(await (await operator.request.get(`${evaluatorCase}/materiales/${materialId}`)).body()).toEqual(evidence);
  const deliveryTarget = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await evaluator.getByLabel("Alcance de la evaluación").fill("Entrevista y revisión de experiencia en datos");
  await evaluator.getByLabel("Importe", { exact: true }).fill("94");
  await chooseOption(evaluator, "Moneda", "USD");
  await evaluator.getByLabel("Fecha objetivo").fill(deliveryTarget);
  await evaluator.getByRole("button", { name: "Enviar propuesta" }).click();
  await expectStatus(evaluator, "Propuesta por aprobar");

  await page.goto(`${companyPath(orgId)}/${caseId}`);
  await page.getByRole("button", { name: "Aprobar propuesta" }).click();
  await expect(page.getByText("Versión 1 aprobada", { exact: true })).toBeVisible();
  await evaluator.reload();
  await evaluator.getByLabel("Referencia de factura (opcional)").fill(`FAC-${caseId}`);
  await evaluator.getByRole("button", { name: "Solicitar pago" }).click();
  await expectStatus(evaluator, "Pago pendiente");
  await evaluator.getByLabel("Referencia del pago").fill(`PAG-${caseId}`);
  await evaluator.getByRole("button", { name: "Registrar pago", exact: true }).click();
  await expectStatus(evaluator, "Pago registrado");
  await expect(evaluator.getByText(`Referencia del pago PAG-${caseId}`, { exact: true })).toBeVisible();
  await candidate.reload();
  await expect(candidate.getByText(`PAG-${caseId}`, { exact: false })).toHaveCount(0);

  const meetingUrl = "https://example.test/entrevista-evaluacion";
  const startsAt = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
  await evaluator.getByLabel("Fecha y hora de entrevista").fill(startsAt);
  await chooseOption(evaluator, "Zona de referencia", "UTC");
  await evaluator.getByLabel("Enlace de la entrevista (opcional)").fill(meetingUrl);
  await evaluator.getByRole("button", { name: "Agendar entrevista" }).click();
  await expectStatus(evaluator, "Entrevista agendada");
  await candidate.reload();
  await expect(candidate.getByRole("link", { name: "Abrir enlace de la entrevista" })).toHaveAttribute("href", meetingUrl);
  await page.goto(`${companyPath(orgId)}/${caseId}`);
  await expectStatus(page, "Entrevista agendada");
  await expect(page.getByRole("link", { name: "Abrir enlace de la entrevista" })).toHaveCount(0);
  await candidate.getByRole("button", { name: "Pedir cambio de cita" }).click();
  await expectStatus(candidate, "Cambio de cita solicitado");
  const newStartsAt = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  await evaluator.reload();
  await expect(evaluator.getByText("La persona solicitó otro horario.", { exact: true })).toBeVisible();
  await evaluator.getByLabel("Fecha y hora de entrevista").fill(newStartsAt);
  await evaluator.getByRole("button", { name: "Confirmar nueva cita" }).click();
  await expect(evaluator.locator("time")).toHaveAttribute("datetime", `${newStartsAt}:00.000Z`);
  await candidate.reload();
  await expect(candidate.locator("time")).toHaveAttribute("datetime", `${newStartsAt}:00.000Z`);
  await evaluator.getByRole("button", { name: "Marcar entrevista completada" }).click();
  await expectStatus(evaluator, "Informe en preparación");

  const strength = "Comprobó los resultados con consultas reproducibles";
  const privateFact = "Trabajó en el equipo de calidad de datos durante dos años";
  const internalNotes = "Verificar en el seguimiento de Talento Cubano";
  for (const [index, criterion] of [requiredCriterion, customQuestion].entries()) {
    await expect(evaluator.getByRole("group", { name: criterion })).toBeVisible();
    await chooseOption(evaluator, `Resultado del criterio ${index + 1}`, "Cumple");
    await evaluator.getByLabel(`Evidencia o pendiente del criterio ${index + 1}`).fill(strength);
  }
  await evaluator.getByLabel("Fortalezas", { exact: true }).fill(strength);
  await evaluator.getByLabel("Incertidumbres", { exact: true }).fill("Falta revisar las métricas del último proyecto");
  await evaluator.getByLabel("Hecho que puede revisar el profesional").fill(privateFact);
  await evaluator.getByLabel("Notas internas del evaluador").fill(internalNotes);
  await chooseOption(evaluator, "Recomendación para esta vacante", "Avanzar a la siguiente ronda");
  const publish = evaluator.getByRole("button", { name: "Publicar informe" });
  const refreshUrl = (url: URL) => url.pathname === `${evaluatorView}.data`;
  let resumeRefresh = () => {};
  const refresh = new Promise<void>((resolve) => { resumeRefresh = resolve; });
  await evaluator.route(refreshUrl, async (route) => {
    if (route.request().method() === "GET") await refresh;
    await route.continue();
  });
  try {
    await Promise.all([
      evaluator.waitForRequest((request) => request.method() === "GET" && refreshUrl(new URL(request.url()))),
      evaluator.getByRole("button", { name: "Guardar borrador" }).click(),
    ]);
    await expect.poll(async () => (await (await operator.request.get(`${evaluatorCase}/informe`)).json()).internalNotes).toBe(internalNotes);
    await expect(publish).toBeDisabled();
  } finally {
    resumeRefresh();
  }
  expect((await page.request.get(`${companyCase}/informe`)).status()).toBe(404);
  await publish.click();
  await expectStatus(evaluator, "Informe entregado");
  await expect(evaluator.getByText(internalNotes, { exact: true })).toBeVisible();
  expect((await guest.request.get(`${companyCase}/informe`)).status()).toBe(404);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Informe de evaluación" })).toBeVisible();
  await expect(page.getByText("Avanzar a la siguiente ronda", { exact: true })).toBeVisible();
  await expect(page.getByText(privateFact, { exact: true })).toHaveCount(0);
  await expect(page.getByText(internalNotes, { exact: true })).toHaveCount(0);
  await candidate.reload();
  const facts = candidate.getByRole("region", { name: "Revisa los hechos de tu experiencia" }).getByRole("listitem");
  await expect(facts).toHaveText(privateFact);
  await expect(candidate.getByText("Avanzar a la siguiente ronda", { exact: true })).toHaveCount(0);
  await expect(candidate.getByText(internalNotes, { exact: true })).toHaveCount(0);
  await chooseOption(page, "¿Qué pasó después del informe?", "Pasó a otra ronda");
  await page.getByRole("button", { name: "Guardar avance" }).click();
  await expect(page.getByRole("region", { name: "Seguimiento de la empresa" }).getByRole("listitem")).toHaveText("Pasó a otra ronda");
  await guest.clearCookies();
  await candidate.reload();
  await candidate.getByLabel("Correo de la invitación").fill(email);
  await candidate.getByRole("button", { name: "Solicitar enlace de acceso" }).click();
  await expectStatus(candidate, "Si ese correo tiene acceso a la evaluación, recibirás un enlace para volver al caso.");
  const recovery = await readLocalInvitation(localStateDirectory, caseId, "evaluation-reaccess");
  expect(recovery.recipients).toEqual([email]);
  await candidate.goto(recovery.url.href);
  await candidate.getByRole("button", { name: "Confirmar acceso" }).click();
  await expectStatus(candidate, "Informe entregado");
  await expect(facts).toHaveText(privateFact);

  await candidate.getByLabel("¿Qué dato debemos corregir?").fill("El período en el equipo fue de un año.");
  await candidate.getByRole("button", { name: "Pedir corrección" }).click();
  await expectStatus(candidate, "Guardaste tu solicitud.");
  await evaluator.reload();
  const correction = evaluator.getByRole("form", { name: "Resolver solicitud de privacidad" });
  const amendedFact = "Trabajó un año en el equipo de calidad de datos";
  const publicCorrection = "Se corrigió la duración de la experiencia verificada.";
  await correction.getByLabel("Texto corregido para el profesional").fill(amendedFact);
  await correction.getByLabel("Rectificación para la empresa (opcional)").fill(publicCorrection);
  await correction.getByLabel("Respuesta a la persona").fill("Verificamos el período.");
  await correction.getByRole("button", { name: "Guardar resolución" }).click();
  await expect(evaluator.getByText(publicCorrection, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(publicCorrection, { exact: true })).toBeVisible();
  await expect(page.getByText(amendedFact, { exact: true })).toHaveCount(0);
  await candidate.reload();
  await expect(facts).toHaveText(amendedFact);

  await candidate.locator("summary").filter({ hasText: /^Solicitar eliminación$/ }).click();
  const removal = candidate.getByRole("form", { name: "Solicitar eliminación" });
  await removal.getByLabel("Motivo de la solicitud").fill("Quiero retirar la evidencia compartida.");
  await removal.getByRole("button", { name: "Solicitar eliminación" }).click();
  await expectStatus(candidate, "Guardaste tu solicitud.");
  await evaluator.reload();
  await expect(evaluator.getByRole("heading", { name: "Eliminación de materiales", exact: true })).toBeVisible();
  const materialRemoval = evaluator.getByRole("form", { name: "Resolver solicitud de privacidad" });
  await materialRemoval.getByLabel("Respuesta a la persona").fill("Retiramos las evidencias compartidas.");
  await materialRemoval.getByRole("button", { name: "Guardar resolución" }).click();
  await expect(evaluator.getByText("Retiramos las evidencias compartidas.", { exact: true })).toBeVisible();
  expect((await guest.request.get(`${guestCase}/materiales/${materialId}`)).status()).toBe(404);
  expect((await page.request.get(`${companyCase}/informe`)).status()).toBe(200);
  expect(failedHydrationPaths).toEqual([]);

  await guest.close();
  await operator.close();
});
