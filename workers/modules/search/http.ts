import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { problem } from "../../http/problem.ts";
import { companyAuth, type CompanyBindings } from "../companies/access.ts";
import { downloadSharedCv, readSharedCv } from "../profiles/cv.ts";
import { ProfileError } from "../profiles/model.ts";
import { searchCriteriaSchema } from "./criteria.ts";
import {
  listSavedProfiles, readCompanyTalent, requireTalentAccess, saveProfile, SearchError,
  searchPageSchema, searchProfiles, unsaveProfile,
} from "./search.ts";

export const searchRoutes = new Hono<CompanyBindings>();
const requestSize = bodyLimit({
  maxSize: 32 * 1024,
  onError: () => problem(413, "form_too_large", "El formulario supera el tamaño permitido."),
});
const searchRequest = z.strictObject({ criteria: searchCriteriaSchema, page: searchPageSchema.optional() });
const saveRequest = z.strictObject({ profileId: z.uuid() });

searchRoutes.onError((error) => {
  if (error instanceof SearchError || error instanceof ProfileError) return problem(error.status, error.code, error.message);
  console.error({ event: "search_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});

async function jsonBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  const mediaType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") throw new SearchError(400, "invalid_input", "Envía los datos en formato JSON.");
  const input = await request.json().catch(() => null);
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new SearchError(400, "invalid_input", "Revisa los datos del formulario.");
  return parsed.data;
}

searchRoutes.post("/empresas/:orgId/talento/buscar", companyAuth, requestSize, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  const { criteria, page } = await jsonBody(c.req.raw, searchRequest);
  return c.json(await searchProfiles(c.env, access, criteria, page));
});

searchRoutes.get("/empresas/:orgId/talento/:profileId", companyAuth, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  const profileId = c.req.param("profileId");
  const talent = await readCompanyTalent(c.env, access, profileId);
  return c.json({ ...talent, cvAvailable: !!await readSharedCv(c.env, access, profileId) });
});

searchRoutes.get("/empresas/:orgId/talento/:profileId/cv", companyAuth, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  return downloadSharedCv(c.env, access, c.req.param("profileId"));
});

searchRoutes.get("/empresas/:orgId/guardados", companyAuth, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  const { limit, cursor } = c.req.query();
  return c.json(await listSavedProfiles(c.env, access, {
    limit: limit === undefined ? undefined : /^\d+$/.test(limit) ? Number(limit) : NaN,
    cursor,
  }));
});

searchRoutes.post("/empresas/:orgId/guardados", companyAuth, requestSize, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  const { profileId } = await jsonBody(c.req.raw, saveRequest);
  await saveProfile(c.env, access, profileId);
  return c.body(null, 204);
});

searchRoutes.delete("/empresas/:orgId/guardados/:profileId", companyAuth, async (c) => {
  const access = await requireTalentAccess(c.env, c.get("companyActor"), c.req.param("orgId"));
  await unsaveProfile(c.env, access, c.req.param("profileId"));
  return c.body(null, 204);
});
