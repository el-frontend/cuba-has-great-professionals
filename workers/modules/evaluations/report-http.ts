import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { readActor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { companyUnauthenticated } from "../companies/access.ts";
import { requireCaseAccess } from "./access.ts";
import { requireCommandKey } from "./commands.ts";
import { evaluationProblem, invalid, missing } from "./model.ts";
import {
  addEvaluationOutcome, createPrivacyRequest, listPrivacyRequests, outcomeSchema,
  privacyInputSchema, privacyResolutionSchema, publishReport, readCandidateFacts, readEvaluationMetrics,
  readEvaluationOutcomes, readEvaluatorReport, readPublishedReport, reportDraftSchema,
  resolvePrivacyRequest, saveReportDraft,
} from "./reports.ts";

type Bindings = { Bindings: Env };
const companyPath = "/empresas/:orgId/evaluaciones/:caseId";
const evaluatorPath = "/operaciones/evaluaciones/:caseId";
const candidatePath = "/evaluaciones/:caseId/candidato";

const expectedVersion = z.int().positive();
const versioned = z.strictObject({ expectedVersion });
const internalNotes = z.string().max(8000).optional();
const draftInput = versioned.extend({ draft: reportDraftSchema, internalNotes });
const publishInput = versioned.extend({ draft: reportDraftSchema.optional(), internalNotes });
const outcomeInput = versioned.extend({ outcome: outcomeSchema });
const privacyInput = z.discriminatedUnion("kind", [
  privacyInputSchema.options[0].extend({ expectedVersion }),
  privacyInputSchema.options[1].extend({ expectedVersion }),
]);
const decisionInput = privacyResolutionSchema.extend({ expectedVersion });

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
const jsonLimit = bodyLimit({
  maxSize: 512 * 1024,
  onError: () => problem(413, "body_too_large", "El formulario supera el tamaño permitido."),
});

async function jsonInput<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") throw invalid();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw invalid();
  return parsed.data;
}

export const evaluationReportRoutes = new Hono<Bindings>();
evaluationReportRoutes.onError(evaluationProblem);

evaluationReportRoutes.get(`${evaluatorPath}/informe`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  const report = await readEvaluatorReport(c.env, access);
  if (!report) throw missing();
  return c.json(report);
});

evaluationReportRoutes.put(`${evaluatorPath}/informe`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  const { draft, internalNotes, expectedVersion } = await jsonInput(c.req.raw, draftInput);
  return c.json(await saveReportDraft(c.env, access, draft, internalNotes, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationReportRoutes.post(`${evaluatorPath}/informe/publicar`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  const { draft, internalNotes, expectedVersion } = await jsonInput(c.req.raw, publishInput);
  return c.json(await publishReport(c.env, access, draft, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key")), internalNotes));
});

evaluationReportRoutes.get(`${companyPath}/informe`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "company", c.req.param("orgId"));
  const report = await readPublishedReport(c.env, access);
  if (!report) throw missing("No encontramos este informe.");
  return c.json(report);
});

evaluationReportRoutes.get(`${companyPath}/resultados`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "company", c.req.param("orgId"));
  return c.json({ items: await readEvaluationOutcomes(c.env, access) });
});

evaluationReportRoutes.post(`${companyPath}/resultados`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "company", c.req.param("orgId"));
  const { outcome, expectedVersion } = await jsonInput(c.req.raw, outcomeInput);
  return c.json(await addEvaluationOutcome(c.env, access, outcome, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationReportRoutes.get(`${candidatePath}/hechos`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "candidate");
  return c.json({ items: await readCandidateFacts(c.env, access) });
});

evaluationReportRoutes.get(`${candidatePath}/privacidad`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "candidate");
  return c.json({ items: await listPrivacyRequests(c.env, access) });
});

evaluationReportRoutes.post(`${candidatePath}/privacidad`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "candidate");
  const { expectedVersion, ...request } = await jsonInput(c.req.raw, privacyInput);
  return c.json(await createPrivacyRequest(c.env, access, request, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key"))));
});

evaluationReportRoutes.get(`${evaluatorPath}/privacidad`, privateHeaders, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  return c.json({ items: await listPrivacyRequests(c.env, access) });
});

evaluationReportRoutes.post(`${evaluatorPath}/privacidad/:requestId/resolver`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  const { expectedVersion, ...decision } = await jsonInput(c.req.raw, decisionInput);
  return c.json(await resolvePrivacyRequest(
    c.env, access, c.req.param("requestId"), decision, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key")),
  ));
});

evaluationReportRoutes.get("/operaciones/evaluaciones/metricas/resumen", privateHeaders, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) throw companyUnauthenticated();
  return c.json(await readEvaluationMetrics(c.env, actor));
});
