import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { problem } from "../../http/problem.ts";
import { companyAuth, CompanyError, companyProblem, type CompanyBindings } from "./access.ts";
import {
  acceptOrganizationInvite, createOrganization, createOrganizationInvite, listOrganizationMembers,
  listOrganizations, listOrganizationsForReview, readOrganization, removeOrganizationMember, reviewOrganization,
} from "./organizations.ts";

export const companyRoutes = new Hono<CompanyBindings>();
const formLimit = bodyLimit({
  maxSize: 16_384,
  onError: () => problem(400, "invalid_input", "El formulario supera el tamaño permitido."),
});

async function jsonInput(c: Context<CompanyBindings>): Promise<unknown> {
  const contentType = c.req.header("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new CompanyError(400, "invalid_input", "Envía los datos en formato JSON.");
  return c.req.json().catch(() => {
    throw new CompanyError(400, "invalid_input", "Revisa el formulario enviado.");
  });
}

companyRoutes.onError((error) => {
  if (error instanceof CompanyError) return companyProblem(error);
  console.error({ event: "company_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});

companyRoutes.get("/empresas", companyAuth, async (c) =>
  c.json({ organizations: await listOrganizations(c.env, c.get("companyActor")) }),
);

companyRoutes.post("/empresas", companyAuth, formLimit, async (c) =>
  c.json({ organization: await createOrganization(c.env, c.get("companyActor"), await jsonInput(c)) }, 201),
);

companyRoutes.get("/empresas/:orgId", companyAuth, async (c) =>
  c.json({ organization: await readOrganization(c.env, c.get("companyActor"), c.req.param("orgId")) }),
);

companyRoutes.get("/empresas/:orgId/miembros", companyAuth, async (c) =>
  c.json(await listOrganizationMembers(c.env, c.get("companyActor"), c.req.param("orgId"))),
);

companyRoutes.post("/empresas/:orgId/miembros/invitaciones", companyAuth, formLimit, async (c) =>
  c.json({ invitation: await createOrganizationInvite(c.env, c.get("companyActor"), c.req.param("orgId"), await jsonInput(c)) }, 201),
);

companyRoutes.post("/empresas/invitaciones/:inviteId/aceptar", companyAuth, async (c) =>
  c.json(await acceptOrganizationInvite(c.env, c.get("companyActor"), c.req.param("inviteId"))),
);

companyRoutes.delete("/empresas/:orgId/miembros/:userId", companyAuth, async (c) => {
  await removeOrganizationMember(c.env, c.get("companyActor"), c.req.param("orgId"), c.req.param("userId"));
  return c.body(null, 204);
});

companyRoutes.get("/operaciones/empresas", companyAuth, async (c) =>
  c.json({ organizations: await listOrganizationsForReview(c.env, c.get("companyActor")) }),
);

companyRoutes.patch("/operaciones/empresas/:orgId/estado", companyAuth, formLimit, async (c) =>
  c.json({ organization: await reviewOrganization(c.env, c.get("companyActor"), c.req.param("orgId"), await jsonInput(c)) }),
);
