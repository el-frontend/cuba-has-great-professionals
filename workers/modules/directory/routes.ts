import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readActor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import {
  approveDirectoryModality, companyExpectation, createDirectoryCompany, directoryReviewFilters, listDirectoryReview, resolveContribution, saveDirectoryCompany,
  setDirectoryCompanyStatus, submitAnonymousContribution,
} from "./contributions.ts";
import {
  countCareersClick, DirectoryError, directoryFilters, listPublishedCompanies, readPublishedCompanyBySlug,
} from "./directory.ts";

export const directoryRoutes = new Hono<{ Bindings: Env }>();
const noStore = { "Cache-Control": "private, no-store" };
const jsonLimit = bodyLimit({
  maxSize: 65_536,
  onError: () => problem(400, "invalid_input", "El envío supera el tamaño permitido."),
});

function directoryProblem(error: unknown) {
  if (!(error instanceof DirectoryError)) throw error;
  const response = problem(error.status, error.code, error.message);
  if (error.status === 429) response.headers.set("Retry-After", "3600");
  return response;
}

directoryRoutes.get("/directory", async (c) => {
  try {
    const filters = directoryFilters(new URL(c.req.url).searchParams);
    return c.json(await listPublishedCompanies(c.env, filters, new Date()), 200, noStore);
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.get("/directory/:slug", async (c) => {
  const result = await readPublishedCompanyBySlug(c.env, c.req.param("slug"));
  return result ? c.json(result, 200, noStore) : problem(404, "not_found", "No encontramos esta empresa.");
});

directoryRoutes.get("/directory/:slug/careers", async (c) => {
  const now = new Date();
  const company = await readPublishedCompanyBySlug(c.env, c.req.param("slug"), now);
  if (!company?.careersUrl) return problem(404, "not_found", "No encontramos la página de empleo.");
  if (c.req.method === "GET") {
    try {
      await countCareersClick(c.env, company.id, now);
    } catch {
      console.error({ event: "directory_careers_metric_error" });
    }
  }
  return new Response(null, {
    status: 302,
    headers: { ...noStore, Location: company.careersUrl, "Referrer-Policy": "no-referrer" },
  });
});

directoryRoutes.post("/directory/contributions", jsonLimit, async (c) => {
  if (!isTrustedAuthOrigin(c.env, c.req.raw)) return problem(403, "forbidden", "Envía el aporte desde ElFrontend Talento.");
  try {
    const input = await c.req.json().catch(() => null);
    const result = await submitAnonymousContribution(c.env, input, c.req.raw.headers);
    return c.json(result, 202, noStore);
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.use("/admin/directory/*", async (c, next) => {
  if (c.req.method !== "GET" && !isTrustedAuthOrigin(c.env, c.req.raw)) {
    return problem(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
  }
  c.header("Cache-Control", noStore["Cache-Control"]);
  await next();
});

directoryRoutes.get("/admin/directory/contributions", async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    return c.json(await listDirectoryReview(c.env, actor, new Date(), directoryReviewFilters(new URL(c.req.url).searchParams)));
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.post("/admin/directory/contributions/:id/resolve", jsonLimit, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    return c.json(await resolveContribution(c.env, actor, c.req.param("id"), await c.req.json().catch(() => null), new Date()));
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.post("/admin/directory/companies", jsonLimit, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    return c.json(await createDirectoryCompany(c.env, actor, await c.req.json().catch(() => null), new Date()), 201);
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.patch("/admin/directory/companies/:id", jsonLimit, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    const input = await c.req.json<{ revision?: number }>().catch(() => null);
    if (typeof input?.revision !== "number" || !Number.isSafeInteger(input.revision) || input.revision < 1) {
      return problem(400, "invalid_input", "Indica la revisión que estás editando.");
    }
    return c.json(await saveDirectoryCompany(c.env, actor, c.req.param("id"), input.revision, input, new Date()));
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.post("/admin/directory/companies/:id/references", jsonLimit, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    const input = await c.req.json<{ revision?: number; kind?: string; verified?: boolean }>().catch(() => null);
    if (input?.verified !== true || !Number.isSafeInteger(input.revision))
      return problem(400, "invalid_input", "Confirma que comprobaste la fuente de la revisión indicada.");
    await approveDirectoryModality(c.env, actor, c.req.param("id"), input.revision!, input.kind, new Date());
    return c.body(null, 204);
  } catch (error) {
    return directoryProblem(error);
  }
});

directoryRoutes.post("/admin/directory/companies/:id/status", jsonLimit, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión para continuar.");
  try {
    const input = await c.req.json<{ revision?: number; status?: string; expectedStatus?: string; statusVersion?: number; reason?: string }>().catch(() => null);
    if (input?.status !== "published" && input?.status !== "archived") {
      return problem(400, "invalid_input", "Indica la revisión y el estado de la ficha.");
    }
    const id = c.req.param("id");
    const expected = companyExpectation(input.revision, input.expectedStatus, input.statusVersion);
    const company = await setDirectoryCompanyStatus(c.env, actor, id, expected, input.status, new Date(), input.reason);
    return c.json(company ?? { id, status: input.status });
  } catch (error) {
    return directoryProblem(error);
  }
});
