import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readActor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { companyUnauthenticated } from "../companies/access.ts";
import { caseAccess } from "./access.ts";
import {
  claimCase, createCase, listCompanyCases, listEvaluatorCases,
  projectCandidateCase, projectCompanyCase, projectEvaluatorCase,
} from "./cases.ts";
import { requireCommandKey } from "./commands.ts";
import { evaluationProblem, invalid, missing, readExpectedVersion } from "./model.ts";

export const evaluationCaseRoutes = new Hono<{ Bindings: Env }>();
const companyPath = "/empresas/:orgId/evaluaciones";
const operatorPath = "/operaciones/evaluaciones";
const candidatePath = "/evaluaciones/:caseId/candidato";

const jsonLimit = bodyLimit({
  maxSize: 64 * 1024,
  onError: () => problem(413, "body_too_large", "El formulario supera el tamaño permitido."),
});

async function jsonInput(request: Request): Promise<unknown> {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") throw invalid();
  try {
    return await request.json();
  } catch {
    throw invalid();
  }
}

async function requireActor(env: Env, request: Request) {
  const actor = await readActor(env, request.headers);
  if (!actor) throw companyUnauthenticated();
  return actor;
}

evaluationCaseRoutes.onError(evaluationProblem);

evaluationCaseRoutes.post(companyPath, jsonLimit, async (c) => {
  const request = c.req.raw;
  if (!isTrustedAuthOrigin(c.env, request)) {
    return problem(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
  }
  const actor = await requireActor(c.env, request);
  const key = requireCommandKey(c.req.header("Idempotency-Key"));
  const result = await createCase(c.env, actor, c.req.param("orgId"), await jsonInput(request), key);
  c.header("Cache-Control", "private, no-store");
  return c.json(result, 201);
});

evaluationCaseRoutes.get(companyPath, async (c) => {
  const actor = await requireActor(c.env, c.req.raw);
  const items = await listCompanyCases(c.env, actor, c.req.param("orgId"));
  c.header("Cache-Control", "private, no-store");
  return c.json({ items });
});

evaluationCaseRoutes.get(`${companyPath}/:caseId`, async (c) => {
  const access = await caseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "company", c.req.param("orgId"));
  if (access?.audience !== "company") throw missing();
  c.header("Cache-Control", "private, no-store");
  return c.json(projectCompanyCase(access));
});

evaluationCaseRoutes.get(operatorPath, async (c) => {
  const actor = await requireActor(c.env, c.req.raw);
  const items = await listEvaluatorCases(c.env, actor);
  c.header("Cache-Control", "private, no-store");
  return c.json({ items });
});

evaluationCaseRoutes.get(`${operatorPath}/:caseId`, async (c) => {
  const access = await caseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  if (access?.audience !== "evaluator") throw missing();
  c.header("Cache-Control", "private, no-store");
  return c.json(projectEvaluatorCase(access.case));
});

evaluationCaseRoutes.post(`${operatorPath}/:caseId/reclamar`, jsonLimit, async (c) => {
  const request = c.req.raw;
  if (!isTrustedAuthOrigin(c.env, request)) {
    return problem(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
  }
  const actor = await requireActor(c.env, request);
  const key = requireCommandKey(c.req.header("Idempotency-Key"));
  const input = await jsonInput(request);
  if (typeof input !== "object" || input === null || !("expectedVersion" in input) || Object.keys(input).length !== 1) {
    throw invalid();
  }
  const result = await claimCase(c.env, actor, c.req.param("caseId"), readExpectedVersion(input.expectedVersion), key);
  c.header("Cache-Control", "private, no-store");
  return c.json(result);
});

evaluationCaseRoutes.get(candidatePath, async (c) => {
  const access = await caseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "candidate");
  if (access?.audience !== "candidate") throw missing();
  c.header("Cache-Control", "private, no-store");
  return c.json(projectCandidateCase(access.case));
});
