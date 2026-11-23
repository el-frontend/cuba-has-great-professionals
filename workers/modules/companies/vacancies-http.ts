import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { problem } from "../../http/problem.ts";
import { CompanyError, companyAuth, type CompanyBindings } from "./access.ts";
import { createVacancy, listVacancies, updateVacancy, VacancyError } from "./vacancies.ts";

export const vacancyRoutes = new Hono<CompanyBindings>();
const path = "/empresas/:orgId/vacantes";
const jsonLimit = bodyLimit({
  maxSize: 256 * 1024,
  onError: () => problem(413, "body_too_large", "El formulario supera el tamaño permitido."),
});

async function jsonInput(request: Request): Promise<unknown> {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json")
    throw new VacancyError(400, "invalid_input", "Envía los datos de la vacante en formato JSON.");
  try {
    return await request.json();
  } catch {
    throw new VacancyError(400, "invalid_input", "Revisa los datos de la vacante.");
  }
}

vacancyRoutes.onError((error) => {
  if (error instanceof VacancyError && error.field) {
    return Response.json(
      { error: { code: error.code, message: error.message, field: error.field } },
      { status: error.status, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (error instanceof CompanyError) return problem(error.status, error.code, error.message);
  console.error({ event: "vacancy_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});

vacancyRoutes.get(path, companyAuth, async (c) => {
  const items = await listVacancies(c.env, c.get("companyActor"), c.req.param("orgId"));
  return c.json({ items });
});

vacancyRoutes.post(path, companyAuth, jsonLimit, async (c) => {
  const vacancy = await createVacancy(c.env, c.get("companyActor"), c.req.param("orgId"), await jsonInput(c.req.raw));
  return c.json({ vacancy }, 201);
});

vacancyRoutes.patch(`${path}/:vacancyId`, companyAuth, jsonLimit, async (c) => {
  const vacancy = await updateVacancy(
    c.env, c.get("companyActor"), c.req.param("orgId"), c.req.param("vacancyId"), await jsonInput(c.req.raw),
  );
  return c.json({ vacancy });
});
