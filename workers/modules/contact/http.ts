import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { problem } from "../../http/problem.ts";
import { companyAuth, requireCompanyAccess, CompanyError, companyProblem, type CompanyBindings } from "../companies/access.ts";
import {
  closeThread, ContactError, listReports, listThreads, readReport, readThread,
  replyToThread, reportThread, reviewReport, startThread, type Participant, type StartThreadInput,
} from "./threads.ts";

export const contactRoutes = new Hono<CompanyBindings>();
const formLimit = bodyLimit({
  maxSize: 32_768,
  onError: () => problem(400, "invalid_input", "El formulario supera el tamaño permitido."),
});

async function jsonInput(c: Context<CompanyBindings>): Promise<unknown> {
  const type = c.req.header("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") throw new ContactError(400, "invalid_input", "Envía los datos en formato JSON.");
  return c.req.json().catch(() => { throw new ContactError(400, "invalid_input", "Revisa el formulario enviado."); });
}

const professional = (c: Context<CompanyBindings>): Participant => ({ kind: "professional", userId: c.get("companyActor").userId });
const employer = (c: Context<CompanyBindings>, orgId: string): Participant => ({ kind: "company", orgId, userId: c.get("companyActor").userId });

contactRoutes.onError((error) => {
  if (error instanceof ContactError) return problem(error.status, error.code, error.message);
  if (error instanceof CompanyError) return companyProblem(error);
  console.error({ event: "contact_error" });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});

contactRoutes.get("/empresas/:orgId/contactos", companyAuth, async (c) =>
  c.json({ threads: await listThreads(c.env, employer(c, c.req.param("orgId"))) }),
);

contactRoutes.post("/empresas/:orgId/contactos", companyAuth, formLimit, async (c) => {
  const access = await requireCompanyAccess(c.env, c.get("companyActor"), c.req.param("orgId"), { verified: true });
  return c.json({ thread: await startThread(c.env, access, await jsonInput(c) as StartThreadInput) }, 201);
});

contactRoutes.get("/empresas/:orgId/contactos/:threadId", companyAuth, async (c) =>
  c.json(await readThread(c.env, employer(c, c.req.param("orgId")), c.req.param("threadId"))),
);

contactRoutes.post("/empresas/:orgId/contactos/:threadId/respuestas", companyAuth, formLimit, async (c) =>
  c.json({ message: await replyToThread(c.env, employer(c, c.req.param("orgId")), c.req.param("threadId"), await jsonInput(c)) }, 201),
);

contactRoutes.get("/talento/contactos", companyAuth, async (c) =>
  c.json({ threads: await listThreads(c.env, professional(c)) }),
);

contactRoutes.get("/talento/contactos/:threadId", companyAuth, async (c) =>
  c.json(await readThread(c.env, professional(c), c.req.param("threadId"))),
);

contactRoutes.post("/talento/contactos/:threadId/respuestas", companyAuth, formLimit, async (c) =>
  c.json({ message: await replyToThread(c.env, professional(c), c.req.param("threadId"), await jsonInput(c)) }, 201),
);

contactRoutes.post("/talento/contactos/:threadId/cerrar", companyAuth, async (c) =>
  c.json({ thread: await closeThread(c.env, professional(c), c.req.param("threadId")) }),
);

contactRoutes.post("/talento/contactos/:threadId/reportar", companyAuth, formLimit, async (c) =>
  c.json({ report: await reportThread(c.env, professional(c), c.req.param("threadId"), await jsonInput(c)) }, 201),
);

contactRoutes.get("/operaciones/reportes-contacto", companyAuth, async (c) =>
  c.json({ reports: await listReports(c.env, c.get("companyActor")) }),
);

contactRoutes.get("/operaciones/reportes-contacto/:reportId", companyAuth, async (c) =>
  c.json(await readReport(c.env, c.get("companyActor"), c.req.param("reportId"))),
);

contactRoutes.patch("/operaciones/reportes-contacto/:reportId", companyAuth, formLimit, async (c) =>
  c.json({ report: await reviewReport(c.env, c.get("companyActor"), c.req.param("reportId"), await jsonInput(c)) }),
);
