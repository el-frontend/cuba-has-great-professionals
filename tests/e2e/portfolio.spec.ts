import { expect, test } from "@playwright/test";
import { fixtureOrigin, loginAs } from "./fixtures";

test("el portafolio solo aparece tras la aprobación del operador y se retira al pausar el perfil", async ({ browser, page }) => {
  test.slow();
  const owner = await browser.newContext({ baseURL: fixtureOrigin });
  try {
    await loginAs(owner.request, "public-talent");
    const origin = { Origin: fixtureOrigin };
    const fields = {
      displayName: "Luz Sierra",
      primaryRole: "Desarrolladora frontend",
      skills: ["React", "TypeScript"],
      visibility: "visible",
      contactAllowed: true,
      shareProjects: true,
      salaryExpectation: "6000 EUR",
      projects: [{
        id: crypto.randomUUID(),
        name: "Atlas abierto",
        url: "https://example.test/atlas",
        contribution: "Construyó la interfaz del mapa.",
        technologies: ["React"],
        outcome: "",
      }],
    };
    const created = await owner.request.put("/api/me/profile", {
      headers: origin,
      data: { ...fields, revision: 0, expectedProfileId: null },
    });
    expect(created.ok()).toBeTruthy();
    const { profile } = await created.json();
    const detail = `/portafolios/${profile.id}`;

    await page.goto("/portafolios");
    await expect(page.getByRole("heading", { name: "Portafolios", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Luz Sierra" })).toHaveCount(0);
    const hidden = await page.request.get(detail);
    expect(hidden.status()).toBe(404);
    expect(hidden.headers()["cache-control"]).toContain("no-store");
    const sitemap = async () => (await page.request.get("/sitemap.xml")).text();
    const sitemapEntry = `<loc>${fixtureOrigin}${detail}</loc>`;
    expect(await sitemap()).not.toContain(sitemapEntry);

    const editor = await owner.newPage();
    await editor.goto("/perfil/portafolio");
    const consent = editor.getByRole("checkbox", { name: /Autorizo la publicación/ });
    await expect(consent).toHaveAttribute("data-slot", "checkbox");
    const submission = editor.getByRole("form", { name: "Enviar portafolio a revisión" });
    expect(await submission.evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(false);
    await consent.check();
    await editor.getByRole("button", { name: "Enviar a revisión" }).click();
    await expect(editor.getByRole("status")).toContainText("En revisión");
    expect((await page.request.get(detail)).status()).toBe(404);
    expect((await owner.request.get("/admin/portafolios")).status()).toBe(403);

    const moderation = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      await loginAs(moderation.request, "operator");
      const reviewer = await moderation.newPage();
      await reviewer.goto("/admin");
      const priority = reviewer.getByRole("region", { name: "Pendientes prioritarios" });
      await expect(priority.getByRole("link", { name: /Luz Sierra/ })).toBeVisible();
      await expect(reviewer.getByRole("link", { name: "Revisar portafolios", exact: true })).toHaveAttribute("href", "/admin/portafolios");
      await reviewer.goto("/admin/portafolios");
      await expect(reviewer.getByRole("combobox", { name: "Estado", exact: true })).toHaveAttribute("data-slot", "select-trigger");
      await reviewer.getByRole("searchbox", { name: "Nombre profesional" }).fill("Luz");
      await reviewer.getByRole("button", { name: "Buscar solicitudes" }).click();
      await expect(reviewer).toHaveURL(/[?&]q=Luz(?:&|$)/);
      const queue = new URL(reviewer.url());
      await reviewer.getByRole("link", { name: "Luz Sierra" }).click();
      await expect(reviewer.getByRole("link", { name: "Volver a Portafolios" })).toHaveAttribute("href", queue.pathname + queue.search);
      await expect(reviewer.getByRole("heading", { name: "Versión enviada" })).toBeVisible();
      await expect(reviewer.getByRole("combobox", { name: "Decisión", exact: true })).toHaveAttribute("data-slot", "select-trigger");
      await expect(reviewer.getByText("6000 EUR")).toHaveCount(0);
      await reviewer.getByRole("button", { name: "Aprobar y publicar" }).click();
      await expect(reviewer.getByRole("status")).toContainText("Aprobado");
      await editor.reload();
      await expect(editor.getByRole("link", { name: "Ver mi portafolio público" })).toBeVisible();
    } finally {
      await moderation.close();
    }

    await page.goto("/");
    const activity = page.getByRole("region", { name: "Actividad de Talento Cubano" });
    for (const label of ["1 portafolio activo", "Remoto y patrocinio de visa", "Comunidad abierta"]) {
      await expect(activity.getByText(label, { exact: true })).toBeVisible();
    }
    await page.getByRole("link", { name: "Luz Sierra" }).click();
    await expect(page.getByRole("heading", { name: "Luz Sierra" })).toBeVisible();
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", `${fixtureOrigin}${detail}`);
    await expect(page.locator('head meta[name="description"]')).toHaveAttribute("content", /Luz Sierra.*Desarrolladora frontend/);
    expect(await sitemap()).toContain(sitemapEntry);
    await expect(page.getByRole("link", { name: "Atlas abierto" })).toBeVisible();
    await expect(page.getByText("6000 EUR")).toHaveCount(0);
    await expect(page.getByText("portafolio@example.test")).toHaveCount(0);

    await page.goto("/portafolios");
    const filters = page.getByRole("navigation", { name: "Filtrar portafolios" });
    await filters.getByRole("link", { name: "TypeScript" }).click();
    await expect(page).toHaveURL(/\?habilidad=TypeScript$/);
    await expect(filters.getByRole("link", { name: "TypeScript" })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("link", { name: "Luz Sierra" })).toBeVisible();
    await filters.getByRole("link", { name: "Next.js" }).click();
    await expect(page.getByRole("heading", { name: "Sin coincidencias" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Luz Sierra" })).toHaveCount(0);

    await editor.goto("/perfil");
    const visibility = editor.getByRole("combobox", { name: "Visibilidad del perfil" });
    await expect(visibility).toHaveAttribute("data-slot", "select-trigger");
    await visibility.click();
    await editor.getByRole("option", { name: "En pausa", exact: true }).click();
    await editor.getByRole("button", { name: "Guardar perfil" }).click();
    await expect(editor.getByRole("status")).toContainText("Perfil guardado");
    await editor.goto("/perfil/portafolio");
    await expect(editor.getByRole("link", { name: "Ver mi portafolio público" })).toHaveCount(0);
    await expect.poll(async () => (await page.request.get(detail)).status()).toBe(404);
    expect(await sitemap()).not.toContain(sitemapEntry);
  } finally {
    await owner.close();
  }
});
