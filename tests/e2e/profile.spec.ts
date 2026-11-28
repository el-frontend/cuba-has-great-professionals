import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fixtureAccounts, loginAs } from "./fixtures";

test("recuperar el borrador tras una desconexión y comparar un conflicto", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page.request, "professional");
  await page.goto("/perfil");
  await page.getByLabel("Nombre profesional").fill("Base guardada");
  const remoteWorkLabel = "Trabajo remoto desde Cuba";
  const remoteWork = page.getByRole("checkbox", { name: remoteWorkLabel, exact: true });
  const remoteWorkText = page.getByText(remoteWorkLabel, { exact: true });
  await expect(remoteWork).toHaveAttribute("data-slot", "checkbox");
  await expect(remoteWork).not.toBeChecked();
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const control = (await remoteWork.boundingBox())!;
    const label = (await remoteWorkText.boundingBox())!;
    expect(label.x).toBeGreaterThan(control.x + control.width);
    expect(Math.abs(label.y - control.y)).toBeLessThan(control.height);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await remoteWorkText.click();
  await expect(remoteWork).toBeChecked();
  const relocation = page.getByRole("checkbox", { name: "Me interesa reubicarme", exact: true });
  await relocation.focus();
  await page.keyboard.press("Space");
  await expect(relocation).toBeChecked();
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Perfil guardado");
  await page.reload();
  await expect(remoteWork).toBeChecked();
  await expect(relocation).toBeChecked();
  await page.getByLabel("Nombre profesional").fill("Borrador local");
  let fail = true;
  await page.route("**/api/me/profile", async (route) => {
    if (route.request().method() === "PUT" && fail) {
      fail = false;
      await route.abort();
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("reintentar");
  await page.reload();
  await expect(page.getByLabel("Nombre profesional")).toHaveValue("Borrador local");
  const current = await (await page.request.get("/api/me/profile")).json();
  const remote = await page.request.put("/api/me/profile", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      expectedProfileId: current.profile.id,
      revision: current.profile.revision,
      displayName: "Cambio de otra sesión",
    },
  });
  expect(remote.ok()).toBeTruthy();
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Revisar el conflicto" })).toBeVisible();
  await page.getByText("Ver diferencias").click();
  await expect(page.getByText("Guardado · Cambio de otra sesión")).toBeVisible();
  await page.getByRole("button", { name: "Guardar mi borrador sobre esta revisión" }).click();
  await expect(page.getByRole("status")).toContainText("Perfil guardado");
  await page.getByRole("link", { name: "Vista previa", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Borrador local" })).toBeVisible();
});
test("reintentar el CV conserva los cambios pendientes del perfil", async ({ page }) => {
  await loginAs(page.request, "cv-owner");
  await page.goto("/perfil");
  await page.getByLabel("Nombre profesional").fill("Dueña del CV");
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Perfil guardado");
  await page.getByLabel("Rol principal").fill("Cambio pendiente");
  await page.getByLabel("Archivo PDF").setInputFiles({
    name: "curriculo.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 muestra"),
  });
  await page.route("**/api/me/profile/cv", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Guardar CV", exact: true }).click();
  await expect(page.getByText("No pudimos confirmar la carga. Puedes reintentar el CV.")).toBeVisible();
  await page.getByRole("button", { name: "Guardar CV", exact: true }).click();
  await expect(page.getByRole("link", { name: "curriculo.pdf" })).toBeVisible();
  await expect(page.getByLabel("Rol principal")).toHaveValue("Cambio pendiente");
  const attachment = await page.request.get("/api/me/profile/cv");
  expect(attachment.headers()["content-disposition"]).toContain("attachment");
  expect(attachment.headers()["cache-control"]).toBe("private, no-store");
});
test("una pestaña del perfil eliminado no sobrescribe el que se creó después", async ({ page, request }) => {
  await loginAs(page.request, "professional");
  await loginAs(request, "operator");
  await page.goto("/perfil");
  await page.getByLabel("Nombre profesional").fill("Perfil anterior");
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Perfil guardado");
  const current = await (await page.request.get("/api/me/profile")).json();
  await page.getByLabel("Nombre profesional").fill("Texto de una pestaña anterior");
  const origin = new URL(page.url()).origin;
  const removal = await page.request.post("/api/me/profile/removal", {
    headers: { Origin: origin, "X-Expected-Profile-Id": current.profile.id },
  });
  expect(removal.status()).toBe(202);
  const { id } = await removal.json();
  const resolved = await request.post("/api/admin/profiles/removals/" + id + "/resolve", {
    headers: { Origin: origin },
  });
  expect(resolved.status()).toBe(204);
  const created = await page.request.put("/api/me/profile", {
    headers: { Origin: origin },
    data: { revision: 0, expectedProfileId: null, displayName: "Nuevo tras retiro" },
  });
  expect(created.ok()).toBeTruthy();
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("perfil anterior");
  await expect(page.getByRole("button", { name: "Guardar mi borrador sobre esta revisión" })).toHaveCount(0);
  await page.getByRole("link", { name: "Abrir perfil actual" }).click();
  await expect(page.getByLabel("Nombre profesional")).toHaveValue("Nuevo tras retiro");
});

test("caducar una sesión conserva el borrador y cerrarla lo limpia en otras pestañas", async ({ page, context }) => {
  const scope = createHash("sha256").update(fixtureAccounts.professional.id).digest("hex");
  const key = `elf:profile:draft:${scope}`;
  const getDraft = (tab: typeof page) => tab.evaluate((storageKey) => sessionStorage.getItem(storageKey), key);

  await loginAs(page.request, "professional");
  await page.goto("/cuenta");
  await page.evaluate((storageKey) => sessionStorage.setItem(storageKey, "borrador pendiente"), key);
  await context.clearCookies();
  await page.goto("/perfil");
  await expect(page).toHaveURL(/\/cuenta$/);
  expect(await getDraft(page)).toBe("borrador pendiente");

  await loginAs(page.request, "professional");
  await page.goto("/cuenta");
  const other = await context.newPage();
  await other.goto("/empresas");
  await other.evaluate((storageKey) => sessionStorage.setItem(storageKey, "borrador de la segunda pestaña"), key);
  const editor = await context.newPage();
  await editor.goto("/perfil");
  await expect(editor.getByRole("heading", { name: "Mi perfil profesional" })).toBeVisible();
  expect(await getDraft(editor)).toBeNull();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  await expect.poll(() => getDraft(page)).toBeNull();
  await expect.poll(() => getDraft(other)).toBeNull();
  await expect(editor).toHaveURL(/\/cuenta$/);
});

test("dos primeras pestañas conservan el borrador y comparan antes de adoptar el perfil creado", async ({
  page,
  context,
}) => {
  await loginAs(page.request, "operator");
  const competing = await context.newPage();
  await Promise.all([page.goto("/perfil"), competing.goto("/perfil")]);
  await page.getByLabel("Nombre profesional").fill("Primer nombre guardado");
  await competing.getByLabel("Nombre profesional").fill("Cambios de mi segunda pestaña");
  await page.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Perfil guardado");
  await competing.getByRole("button", { name: "Guardar perfil", exact: true }).click();
  await expect(competing.getByRole("heading", { name: "Revisar el conflicto" })).toBeVisible();
  await competing.reload();
  await expect(competing.getByLabel("Nombre profesional")).toHaveValue("Cambios de mi segunda pestaña");
  await competing.getByText("Ver diferencias").click();
  await expect(competing.getByText("Guardado · Primer nombre guardado")).toBeVisible();
  const before = await (await competing.request.get("/api/me/profile")).json();
  expect(before.profile.displayName).toBe("Primer nombre guardado");
  await competing.getByRole("button", { name: "Guardar mi borrador sobre esta revisión" }).click();
  await expect(competing.getByRole("status")).toContainText("Perfil guardado");
  const after = await (await competing.request.get("/api/me/profile")).json();
  expect(after.profile).toMatchObject({
    id: before.profile.id,
    displayName: "Cambios de mi segunda pestaña",
    revision: before.profile.revision + 1,
  });
});
