import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { directoryRoutes } from "../../workers/modules/directory/routes";
import { readPublishedCompany } from "../../workers/modules/directory/directory";
import {
  approveDirectoryModality, createDirectoryCompany, listDirectoryReview, publishDirectoryCompany, purgeClosedContributionContacts,
  resolveContribution, saveDirectoryCompany, submitContribution,
} from "../../workers/modules/directory/contributions";
import { afterDays, createOperator, createUser, draft, env, migrateDirectory, resetDirectory, reviewed } from "./fixtures";
import { readActor } from "../../workers/auth/actor";

vi.mock("../../workers/auth/actor", { spy: true });
beforeAll(migrateDirectory);
beforeEach(async () => { vi.mocked(readActor).mockReset(); await resetDirectory(); });

const contribution = () => ({
  submissionId: crypto.randomUUID(), companyName: draft.name, kind: "remote_cuba" as const,
  sourceUrl: "https://www.firma.example.test/prueba",
});

const post = (input: unknown, origin = env.APP_ORIGIN) => directoryRoutes.request("/directory/contributions", {
  method: "POST", headers: { origin, "content-type": "application/json", "cf-connecting-ip": "203.0.113.1" }, body: JSON.stringify(input),
}, env);

it("acepta aporte sin correo y responde con el mismo identificador a reintentos simultáneos", async () => {
  const input = contribution();
  const responses = await Promise.all([post(input), post(input)]);
  for (const response of responses) expect(response.status).toBe(202);
  expect(await responses[0].json()).toEqual(await responses[1].json());
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM directory_contribution").first("count")).toBe(1);
  expect(await env.DB.prepare("SELECT follow_up_email FROM directory_contribution").first("follow_up_email")).toBeNull();
  expect((await post(input, "https://otra.example.test")).status).toBe(403);
});

it("aplica un límite estable con un reintento válido y rechaza esquemas inseguros", async () => {
  const input = contribution();
  expect((await post({ ...input, sourceUrl: "javascript:alert(1)" })).status).toBe(400);
  const first = await post(input);
  expect(first.status).toBe(202);
  for (let index = 0; index < 9; index++) expect((await post(contribution())).status).toBe(202);
  const limited = await post(contribution());
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("3600");
  expect(await (await post(input)).json()).toEqual(await first.json());
});

it("pide operador, preserva evidencia agrupada y solo sugiere coincidencias de dominio", async () => {
  const user = await createUser();
  vi.mocked(readActor).mockResolvedValue(user);
  expect((await directoryRoutes.request("/admin/directory/contributions", {}, env)).status).toBe(403);
  const actor = await createOperator();
  vi.mocked(readActor).mockResolvedValue(actor);
  expect((await directoryRoutes.request("/admin/directory/contributions", {}, env)).status).toBe(200);

  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  const sibling = await createDirectoryCompany(env, actor, { ...draft, name: "Otra firma" }, reviewed);
  const primary = await submitContribution(env, contribution());
  const grouped = await submitContribution(env, { ...contribution(), followUpEmail: "borrar@example.test" });
  await resolveContribution(env, actor, grouped.id, { action: "group", groupedIntoId: primary.id, note: "Misma referencia" }, reviewed);
  await resolveContribution(env, actor, primary.id, { action: "accept", companyId: company.id, revision: company.revision, verified: true }, reviewed);
  const review = await listDirectoryReview(env, actor, reviewed);
  expect(review.contributions.find(({ id }) => id === grouped.id)).toMatchObject({
    sourceUrl: contribution().sourceUrl, groupedIntoId: primary.id,
    suggestedCompanies: expect.arrayContaining([expect.objectContaining({ id: company.id }), expect.objectContaining({ id: sibling.id })]),
  });
  expect(review.companies).toHaveLength(2);
  expect(await purgeClosedContributionContacts(env, afterDays(29))).toBe(0);
  const expired = await listDirectoryReview(env, actor, afterDays(30));
  expect(expired.contributions.find(({ id }) => id === grouped.id)?.followUpEmail).toBeNull();
  expect(await purgeClosedContributionContacts(env, afterDays(30))).toBe(1);
  expect(await env.DB.prepare("SELECT follow_up_email, source_url FROM directory_contribution WHERE id = ?")
    .bind(grouped.id).first()).toMatchObject({ follow_up_email: null, source_url: contribution().sourceUrl });
});

it("publica con revisión comprobada, mantiene separadas las ediciones y marca revalidación el día 91", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, { ...draft, modalities: [] }, reviewed);
  await expect(publishDirectoryCompany(env, actor, company.id, company.revision, reviewed)).rejects.toMatchObject({ status: 400 });
  const next = await saveDirectoryCompany(env, actor, company.id, company.revision, draft, reviewed);
  await expect(publishDirectoryCompany(env, actor, company.id, company.revision, reviewed)).rejects.toMatchObject({ status: 409 });
  await approveDirectoryModality(env, actor, company.id, next.revision, "remote_cuba", reviewed);
  await publishDirectoryCompany(env, actor, company.id, next.revision, reviewed);
  expect((await listDirectoryReview(env, actor, afterDays(90))).companies[0].needsReview).toBe(false);
  expect((await listDirectoryReview(env, actor, afterDays(91))).companies[0].needsReview).toBe(true);

  const edited = await saveDirectoryCompany(env, actor, company.id, next.revision, { ...draft, name: "Nombre nuevo" }, reviewed);
  expect((await readPublishedCompany(env, company.id))?.name).toBe(draft.name);
  await publishDirectoryCompany(env, actor, company.id, edited.revision, reviewed);
  expect((await readPublishedCompany(env, company.id))?.name).toBe("Nombre nuevo");
  const events = await env.DB.prepare("SELECT action FROM audit_event WHERE entity_id = ? ORDER BY rowid").bind(company.id).all();
  expect(events.results.map(({ action }) => action)).toEqual([
    "directory.company.created", "directory.company.edited", "directory.company.published",
    "directory.company.edited", "directory.company.published",
  ]);
});

it("evita que dos guardados o dos decisiones simultáneas sobrescriban el historial", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  const concurrent = await Promise.allSettled([
    saveDirectoryCompany(env, actor, company.id, company.revision, { ...draft, name: "Edición A" }, reviewed),
    saveDirectoryCompany(env, actor, company.id, company.revision, { ...draft, name: "Edición B" }, reviewed),
  ]);
  expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(concurrent.find((result) => result.status === "rejected")).toMatchObject({ reason: { status: 409 } });

  const item = await submitContribution(env, contribution());
  const decisions = await Promise.allSettled([
    resolveContribution(env, actor, item.id, { action: "accept", companyId: company.id, revision: company.revision + 1, verified: true }, reviewed),
    resolveContribution(env, actor, item.id, { action: "discard", note: "La fuente no corresponde" }, reviewed),
  ]);
  expect(decisions.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(decisions.find((result) => result.status === "rejected")).toMatchObject({ reason: { status: 409 } });
  expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM audit_event WHERE entity_id = ?")
    .bind(item.id).first("count")).toBe(1);
});

it("rechaza que el mismo identificador sustituya datos sustantivos y permite omitir el correo al reintentar", async () => {
  const input = { ...contribution(), explanation: "Descripción original", followUpEmail: "primero@example.test" };
  const first = await post(input);
  expect(first.status).toBe(202);
  const noEmail = await post({ ...input, followUpEmail: undefined });
  expect(noEmail.status).toBe(202);
  expect(await noEmail.json()).toEqual(await first.json());
  for (const mutation of [
    { companyName: "Otra empresa" }, { kind: "visa_sponsorship" },
    { sourceUrl: "https://example.test/otra" }, { explanation: "Descripción nueva" },
  ]) {
    expect((await post({ ...input, ...mutation })).status).toBe(409);
  }
});

it("permite guardar patrocinio en borrador y exige destino para publicarlo", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, {
    ...draft, modalities: draft.modalities.map((item) => ({ ...item, kind: "visa_sponsorship", destinationCountries: [] })),
  }, reviewed);
  await expect(publishDirectoryCompany(env, actor, company.id, company.revision, reviewed))
    .rejects.toMatchObject({ status: 400 });
});

it("rechaza el estado obsoleto aunque la revisión de contenido no haya cambiado", async () => {
  const actor = await createOperator();
  vi.mocked(readActor).mockResolvedValue(actor);
  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  const change = (status: string, expectedStatus: string, statusVersion: number) =>
    directoryRoutes.request(`/admin/directory/companies/${company.id}/status`, {
      method: "POST", headers: { origin: env.APP_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ status, expectedStatus, statusVersion, revision: company.revision, reason: "Referencia caducada" }),
    }, env);
  await approveDirectoryModality(env, actor, company.id, company.revision, "remote_cuba", reviewed);
  expect((await change("published", "draft", 0)).status).toBe(200);
  expect((await change("archived", "published", 1)).status).toBe(200);
  expect((await change("published", "draft", 0)).status).toBe(409);
  expect(await readPublishedCompany(env, company.id)).toBeNull();
  expect((await change("published", "archived", 2)).status).toBe(200);
  expect((await change("archived", "published", 1)).status).toBe(409);
});

it("pagina la cola y busca candidatos a agrupar desde el aporte elegido", async () => {
  const actor = await createOperator();
  const items = await Promise.all(Array.from({ length: 30 }, (_, index) =>
    submitContribution(env, { ...contribution(), companyName: `Empresa Número ${index}` })));
  const first = await listDirectoryReview(env, actor, reviewed);
  expect(first.contributions).toHaveLength(25);
  expect(first.nextCursor).toBeTruthy();
  const second = await listDirectoryReview(env, actor, reviewed, { cursor: first.nextCursor!, groupFor: items[0].id, candidateQuery: "Número 27" });
  expect(second.contributions).toHaveLength(5);
  expect(second.contributions.some((item) => first.contributions.some(({ id }) => id === item.id))).toBe(false);
  expect(second.focused?.id).toBe(items[0].id);
  expect(second.candidates).toEqual([{ id: items[27].id, companyName: "Empresa Número 27" }]);
  const byId = await listDirectoryReview(env, actor, reviewed, { groupFor: items[0].id, candidateQuery: items[27].id });
  expect(byId.candidates).toEqual(second.candidates);
});

it("bloquea la publicación de una modalidad hasta la aprobación explícita de su evidencia", async () => {
  const actor = await createOperator();
  const company = await createDirectoryCompany(env, actor, draft, reviewed);
  await expect(publishDirectoryCompany(env, actor, company.id, company.revision, reviewed)).rejects.toMatchObject({ status: 400 });
  const outsider = await createUser();
  await expect(approveDirectoryModality(env, outsider, company.id, company.revision, "remote_cuba", reviewed)).rejects.toMatchObject({ status: 403 });
  await approveDirectoryModality(env, actor, company.id, company.revision, "remote_cuba", reviewed);
  await publishDirectoryCompany(env, actor, company.id, company.revision, reviewed);
  const changed = await saveDirectoryCompany(env, actor, company.id, company.revision, {
    ...draft, modalities: draft.modalities.map(modality => ({ ...modality, sourceUrl: "https://example.test/otra-fuente" })),
  }, reviewed);
  await expect(publishDirectoryCompany(env, actor, company.id, changed.revision, reviewed)).rejects.toMatchObject({ status: 400 });
  expect(await readPublishedCompany(env, company.id)).toMatchObject({ id: company.id });
});
