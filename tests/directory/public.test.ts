import { beforeAll, beforeEach, expect, it } from "vitest";
import { listPublishedCompanies, readPublishedCompany } from "../../workers/modules/directory/directory";
import { approveDirectoryModality, createDirectoryCompany, publishDirectoryCompany, setDirectoryCompanyStatus, submitContribution } from "../../workers/modules/directory/contributions";
import { directoryRoutes } from "../../workers/modules/directory/routes";
import { afterDays, createOperator, draft, env, migrateDirectory, remote, resetDirectory, reviewed } from "./fixtures";

beforeAll(migrateDirectory);
beforeEach(resetDirectory);

it("combina filtros, pagina sin repetir y excluye borradores y fichas archivadas", async () => {
  const actor = await createOperator();
  const create = (name: string, fields = {}) => createDirectoryCompany(env, actor, { ...draft, ...fields, name }, reviewed);
  const winner = await create("Firma A");
  const second = await create("Firma B");
  const archived = await create("Firma X");
  const draftOnly = await create("Firma Y");
  const differentCountry = await create("Firma Canadá", { countryCode: "CA" });
  const differentSector = await create("Firma Editorial", { sector: "Editorial" });
  const differentKind = await create("Firma visas", { modalities: [{ ...remote, kind: "visa_sponsorship", destinationCountries: ["ES"] }] });
  for (const company of [winner, second, archived, differentCountry, differentSector, differentKind]) {
    await approveDirectoryModality(env, actor, company.id, company.revision,
      company.id === differentKind.id ? "visa_sponsorship" : "remote_cuba", reviewed);
    await publishDirectoryCompany(env, actor, company.id, company.revision, reviewed);
  }
  await setDirectoryCompanyStatus(env, actor, archived.id, { revision: archived.revision, status: "published", statusVersion: 1 }, "archived", reviewed, "Referencia caducada");

  const filter = { countryCode: "es", sector: "Tecnología", kind: "remote_cuba", limit: 1 } as const;
  const page = await listPublishedCompanies(env, filter, reviewed);
  expect(page.items.map(({ id }) => id)).toEqual([winner.id]);
  expect(page.nextCursor).toBeTruthy();
  const following = await listPublishedCompanies(env, { ...filter, cursor: page.nextCursor! }, reviewed);
  expect(following.items.map(({ id }) => id)).toEqual([second.id]);
  expect(following.nextCursor).toBeNull();
  expect(await readPublishedCompany(env, winner.id)).toMatchObject({ id: winner.id });
  for (const company of [archived, draftOnly]) {
    expect((await directoryRoutes.request(`/directory/${company.slug}`, {}, env)).status).toBe(404);
  }
});

it("expone solo campos aprobados y retira vacantes al alcanzar el primer vencimiento", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  await submitContribution(env, { submissionId: crypto.randomUUID(), companyName: draft.name, kind: "remote_cuba",
    explanation: "Tengo más detalles", followUpEmail: "aportante@example.test",
  });
  await approveDirectoryModality(env, actor, company.id, company.revision, "remote_cuba", reviewed);
  await publishDirectoryCompany(env, actor, company.id, company.revision, reviewed);

  const request = await directoryRoutes.request(`/directory/${company.slug}`, {}, env);
  expect(request.status).toBe(200);
  const body = await request.text();
  expect(JSON.parse(body).modalities[0]).toMatchObject({ sourceUrl: null, publicSummary: remote.publicSummary });
  for (const privateValue of [remote.sourceUrl, draft.note, "aportante@example.test", actor.email]) {
    expect(body).not.toContain(privateValue);
  }

  const vacancies = async (days: number) => (await listPublishedCompanies(env, {}, afterDays(days))).items[0].modalities[0];
  expect((await vacancies(11)).activeVacancies.map(({ title }) => title)).toEqual(["Vence antes", "Vence a 30 días"]);
  expect((await vacancies(12)).activeVacancies.map(({ title }) => title)).toEqual(["Vence a 30 días"]);
  expect(await vacancies(30)).toMatchObject({ basis: "prior_hire", activeVacancies: [], sourceUrl: null });
});

it("redirecciona al enlace de empleo aprobado y registra solo un total por ficha y fecha", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  const href = `/directory/${company.slug}/careers`;
  expect((await directoryRoutes.request(href, {}, env)).status).toBe(404);
  await approveDirectoryModality(env, actor, company.id, company.revision, "remote_cuba", reviewed);
  await publishDirectoryCompany(env, actor, company.id, company.revision, reviewed);
  const response = await directoryRoutes.request(href, { headers: { Cookie: "private=value" } }, env);
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(draft.careersUrl);
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  const { results } = await env.DB.prepare("SELECT * FROM directory_careers_click").all();
  expect(results).toEqual([{ company_id: company.id, count: 1, day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
});
