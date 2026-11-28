import { bodyLimit } from "hono/body-limit";
import { Hono, type MiddlewareHandler } from "hono";
import { readActor, isOperator, type Actor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { cvState, deleteCv, downloadCv, replaceCv, setCvCompanySharing } from "./cv.ts";
import { forbidden, invalid, ProfileError, requireProfileId } from "./model.ts";
import {
  consentEvidence,
  listRemovals,
  recordProfileEvidence,
  requestProfileRemoval,
  resolveProfileRemoval,
} from "./privacy.ts";
import { previewOwnProfile, readOwnProfile, saveOwnProfile } from "./profiles.ts";

type Bindings = { Bindings: Env; Variables: { actor: Actor } };
export const profileRoutes = new Hono<Bindings>();
export async function profileStorageScope(userId: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId));
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
}
const authorize: MiddlewareHandler<Bindings> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const req = c.req.raw;
  if (req.method !== "GET" && req.method !== "HEAD" && !isTrustedAuthOrigin(c.env, req))
    return problem(403, "forbidden", "Usa el mismo origen para esta solicitud.");
  const actor = await readActor(c.env, req.headers);
  if (!actor) return problem(401, "unauthenticated", "Inicia sesión con una cuenta verificada.");
  const scope = req.headers.get("X-Profile-Account");
  if (scope !== null && scope !== (await profileStorageScope(actor.userId)))
    return problem(403, "account_changed", "La cuenta cambió. Abre de nuevo tu perfil.");
  c.set("actor", actor);
  await next();
};
profileRoutes.use("/me/profile/*", authorize);
profileRoutes.use("/admin/profiles/*", authorize, async (c, next) => {
  if (!(await isOperator(c.env, c.get("actor")))) throw forbidden();
  await next();
});
profileRoutes.onError((e) => {
  if (e instanceof ProfileError) return problem(e.status, e.code, e.message);
  console.error({ event: "profile_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});
const formSize = bodyLimit({
  maxSize: 512 * 1024,
  onError: () => problem(413, "form_too_large", "El formulario supera el tamaño permitido."),
});
async function jsonBody(req: Request) {
  const mediaType = req.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") throw invalid("Envía los datos en formato JSON.");
  const raw = await req.text();
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw invalid("Revisa el formulario enviado.");
}
function version(request: Request) {
  const value = request.headers.get("X-Expected-Version");
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw invalid("Indica la versión esperada del CV.");
  return Number(value);
}
profileRoutes.get("/me/profile", async (c) => {
  const userId = c.get("actor").userId;
  const [profile, state] = await Promise.all([readOwnProfile(c.env, userId), cvState(c.env, userId)]);
  return c.json({ profile, ...state });
});
profileRoutes.put("/me/profile", formSize, async (c) => {
  const { revision, ...input } = await jsonBody(c.req.raw);
  return c.json({ profile: await saveOwnProfile(c.env, c.get("actor").userId, revision, input) });
});
profileRoutes.get("/me/profile/preview", async (c) =>
  c.json(await previewOwnProfile(c.env, c.get("actor").userId)),
);
profileRoutes.put("/me/profile/cv", async (c) => {
  const req = c.req.raw;
  if (!req.body) throw invalid("Selecciona el PDF.");
  if (Number(req.headers.get("Content-Length")) > 5 * 1024 * 1024)
    throw new ProfileError(413, "file_too_large", "El PDF supera el máximo de 5 MiB.");
  let fileName: string;
  try {
    fileName = decodeURIComponent(req.headers.get("X-File-Name") ?? "");
  } catch {
    throw invalid("El nombre del archivo no es válido.");
  }
  return c.json(
    await replaceCv(c.env, c.get("actor").userId, {
      fileName,
      expectedVersion: version(req),
      expectedProfileId: requireProfileId(req.headers.get("X-Expected-Profile-Id")),
      uploadId: req.headers.get("X-Upload-Id") ?? "",
      contentType: req.headers.get("Content-Type") ?? "",
      body: req.body,
    }),
  );
});
profileRoutes.get("/me/profile/cv", async (c) => downloadCv(c.env, c.get("actor").userId));
profileRoutes.patch("/me/profile/cv", formSize, async (c) => {
  const { sharedWithCompanies } = await jsonBody(c.req.raw);
  if (typeof sharedWithCompanies !== "boolean") throw invalid("Indica si quieres compartir el CV.");
  return c.json(await setCvCompanySharing(
    c.env, c.get("actor").userId, requireProfileId(c.req.header("X-Expected-Profile-Id")),
    version(c.req.raw), sharedWithCompanies,
  ));
});
profileRoutes.delete("/me/profile/cv", async (c) => {
  await deleteCv(
    c.env,
    c.get("actor").userId,
    version(c.req.raw),
    requireProfileId(c.req.header("X-Expected-Profile-Id")),
  );
  return c.body(null, 204);
});
profileRoutes.put("/me/profile/evidence/:id/consent", formSize, async (c) => {
  await consentEvidence(c.env, c.get("actor").userId, c.req.param("id"), (await jsonBody(c.req.raw)).consent);
  return c.body(null, 204);
});
profileRoutes.post("/me/profile/removal", async (c) =>
  c.json(
    await requestProfileRemoval(
      c.env,
      c.get("actor").userId,
      new Date(),
      requireProfileId(c.req.header("X-Expected-Profile-Id")),
    ),
    202,
  ),
);
profileRoutes.post("/admin/profiles/:profileId/evidence", formSize, async (c) => {
  const { field, value, scope, profileRevision } = await jsonBody(c.req.raw);
  return c.json(
    await recordProfileEvidence(c.env, c.get("actor"), c.req.param("profileId"), {
      field,
      value,
      scope,
      profileRevision,
    }),
    201,
  );
});
profileRoutes.get("/admin/profiles/removals", async (c) =>
  c.json({ items: await listRemovals(c.env, c.get("actor")) }),
);
profileRoutes.post("/admin/profiles/removals/:id/resolve", formSize, async (c) => {
  const payload = c.req.header("Content-Type") ? await jsonBody(c.req.raw) : null;
  await resolveProfileRemoval(c.env, c.get("actor"), c.req.param("id"), payload?.evaluationMaterialsReviewed === true);
  return c.body(null, 204);
});
