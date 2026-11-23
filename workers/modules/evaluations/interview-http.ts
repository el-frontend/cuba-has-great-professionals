import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { requireCaseAccess } from "./access.ts";
import { requireCommandKey } from "./commands.ts";
import { caseSessionCookie } from "./invitations.ts";
import { completeInterview, readInterview, requestInterviewChange, setInterview, withdrawParticipation, type ScheduleInput } from "./interviews.ts";
import { listCaseMaterials, maximumMaterialBytes, readCaseMaterial, shareCaseMaterial, type MaterialInput } from "./materials.ts";
import { evaluationProblem, invalid, missing, type CaseAccess } from "./model.ts";

type Bindings = { Bindings: Env };
type InterviewContext = Context<Bindings>;
type Audience = CaseAccess["audience"];
const companyPath = "/empresas/:orgId/evaluaciones/:caseId";
const evaluatorPath = "/operaciones/evaluaciones/:caseId";
const candidatePath = "/evaluaciones/:caseId/candidato";

export const evaluationInterviewRoutes = new Hono<Bindings>();
evaluationInterviewRoutes.onError(evaluationProblem);

const privateHeaders = createMiddleware<Bindings>(async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Referrer-Policy", "no-referrer");
  await next();
});

const sameOrigin = createMiddleware<Bindings>(async (c, next) => {
  if (!isTrustedAuthOrigin(c.env, c.req.raw)) {
    return problem(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
  }
  await next();
});

const tooLarge = () => problem(413, "body_too_large", "El formulario supera el tamaño permitido.");
const jsonLimit = bodyLimit({ maxSize: 32 * 1024, onError: tooLarge });
const fileLimit = bodyLimit({ maxSize: maximumMaterialBytes + 16 * 1024, onError: tooLarge });

function contentType(request: Request) {
  return request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
}

const materialLimit = createMiddleware<Bindings>((c, next) =>
  (contentType(c.req.raw) === "multipart/form-data" ? fileLimit : jsonLimit)(c, next),
);

async function jsonInput(request: Request): Promise<unknown> {
  if (contentType(request) !== "application/json") throw invalid();
  return request.json().catch(() => { throw invalid(); });
}

const versionSchema = z.strictObject({ expectedVersion: z.int().positive() });
async function readVersion(request: Request) {
  const parsed = versionSchema.safeParse(await jsonInput(request));
  if (!parsed.success) throw invalid();
  return parsed.data.expectedVersion;
}

function access(c: InterviewContext, audience: Audience) {
  const caseId = c.req.param("caseId");
  if (!caseId) throw missing();
  return requireCaseAccess(c.env, c.req.raw.headers, caseId, audience, c.req.param("orgId"));
}

function interviewView(audience: Audience) {
  return async (c: InterviewContext) => {
    const view = await readInterview(c.env, await access(c, audience));
    if (!view) throw missing();
    return c.json(view);
  };
}

function materialsView(audience: "candidate" | "evaluator") {
  return async (c: InterviewContext) => {
    const items = await listCaseMaterials(c.env, await access(c, audience));
    if (!items) throw missing();
    return c.json({ items });
  };
}

function materialAttachment(audience: "candidate" | "evaluator") {
  return async (c: InterviewContext) => {
    const id = c.req.param("materialId");
    if (!id) throw missing();
    const file = await readCaseMaterial(c.env, await access(c, audience), id);
    if (!file) throw missing();
    return file;
  };
}

async function readMaterialInput(request: Request) {
  if (contentType(request) !== "multipart/form-data") return await jsonInput(request) as MaterialInput;
  const body = await request.formData().catch(() => { throw invalid(); });
  const files = body.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File) || [...body.keys()].some((name) => name !== "file")) throw invalid();
  return { kind: "pdf", file: files[0] } as const;
}

evaluationInterviewRoutes.get(`${companyPath}/entrevista`, privateHeaders, interviewView("company"));
evaluationInterviewRoutes.get(`${evaluatorPath}/entrevista`, privateHeaders, interviewView("evaluator"));
evaluationInterviewRoutes.get(`${candidatePath}/entrevista`, privateHeaders, interviewView("candidate"));
evaluationInterviewRoutes.get(`${evaluatorPath}/materiales`, privateHeaders, materialsView("evaluator"));
evaluationInterviewRoutes.get(`${candidatePath}/materiales`, privateHeaders, materialsView("candidate"));
evaluationInterviewRoutes.get(`${evaluatorPath}/materiales/:materialId`, privateHeaders, materialAttachment("evaluator"));
evaluationInterviewRoutes.get(`${candidatePath}/materiales/:materialId`, privateHeaders, materialAttachment("candidate"));

evaluationInterviewRoutes.post(`${evaluatorPath}/entrevista`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const actor = await access(c, "evaluator");
  const input = await jsonInput(c.req.raw) as ScheduleInput;
  return c.json(await setInterview(c.env, actor, input, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationInterviewRoutes.post(`${evaluatorPath}/entrevista/completar`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const actor = await access(c, "evaluator");
  const version = await readVersion(c.req.raw);
  return c.json(await completeInterview(c.env, actor, version, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationInterviewRoutes.post(`${candidatePath}/entrevista/reagendar`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const actor = await access(c, "candidate");
  const version = await readVersion(c.req.raw);
  return c.json(await requestInterviewChange(c.env, actor, version, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationInterviewRoutes.post(`${candidatePath}/materiales`, privateHeaders, sameOrigin, materialLimit, async (c) => {
  const actor = await access(c, "candidate");
  return c.json(await shareCaseMaterial(c.env, actor, await readMaterialInput(c.req.raw)), 201);
});

evaluationInterviewRoutes.post(`${candidatePath}/retirar`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const actor = await access(c, "candidate");
  const version = await readVersion(c.req.raw);
  const receipt = await withdrawParticipation(c.env, actor, version, requireCommandKey(c.req.header("Idempotency-Key")));
  if (actor.audience === "candidate" && actor.sessionHash) c.header("Set-Cookie", caseSessionCookie(actor.case.id, "", 0));
  return c.json(receipt);
});
