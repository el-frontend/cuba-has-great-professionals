import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { requireCaseAccess } from "./access.ts";
import { readBilling, updateBilling, type BillingCommand } from "./billing.ts";
import { requireCommandKey } from "./commands.ts";
import { EvaluationError, evaluationProblem, invalid, missing } from "./model.ts";

type Bindings = { Bindings: Env };
type BillingContext = Context<Bindings>;
type Audience = "company" | "evaluator";
type Action = BillingCommand["action"];

export const evaluationBillingRoutes = new Hono<Bindings>();
evaluationBillingRoutes.onError(evaluationProblem);

const companyPath = "/empresas/:orgId/evaluaciones/:caseId";
const evaluatorPath = "/operaciones/evaluaciones/:caseId";
const formLimit = bodyLimit({
  maxSize: 32_768,
  onError: () => problem(400, "invalid_input", "El formulario supera el tamaño permitido."),
});

function billingAccess(c: BillingContext, audience: Audience) {
  c.header("Cache-Control", "private, no-store");
  const caseId = c.req.param("caseId");
  if (!caseId) throw missing();
  return requireCaseAccess(c.env, c.req.raw.headers, caseId, audience, c.req.param("orgId"));
}

function view(audience: Audience) {
  return async (c: BillingContext) => {
    const access = await billingAccess(c, audience);
    const billing = await readBilling(c.env, access);
    if (!billing) throw missing();
    return c.json(billing);
  };
}

function change(audience: Audience, action: Action) {
  return async (c: BillingContext) => {
    if (!isTrustedAuthOrigin(c.env, c.req.raw)) {
      throw new EvaluationError(403, "forbidden", "Haz el cambio desde ElFrontend Talento.");
    }
    const access = await billingAccess(c, audience);
    const key = requireCommandKey(c.req.header("Idempotency-Key"));
    if (c.req.header("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") throw invalid();
    const input = await c.req.json<unknown>().catch(() => { throw invalid(); });
    if (!input || typeof input !== "object" || Array.isArray(input) || "action" in input) throw invalid();
    return c.json(await updateBilling(c.env, access, { ...input, action } as BillingCommand, key));
  };
}

evaluationBillingRoutes.get(`${companyPath}/propuesta`, view("company"));
evaluationBillingRoutes.get(`${evaluatorPath}/propuesta`, view("evaluator"));
evaluationBillingRoutes.post(`${evaluatorPath}/propuesta`, formLimit, change("evaluator", "offer"));
evaluationBillingRoutes.post(`${companyPath}/aprobacion`, formLimit, change("company", "approve"));
evaluationBillingRoutes.post(`${evaluatorPath}/pago/solicitar`, formLimit, change("evaluator", "request_payment"));
evaluationBillingRoutes.post(`${evaluatorPath}/pago/confirmar`, formLimit, change("evaluator", "record_payment"));
evaluationBillingRoutes.post(`${companyPath}/cancelar`, formLimit, change("company", "cancel"));
evaluationBillingRoutes.post(`${evaluatorPath}/cancelar`, formLimit, change("evaluator", "cancel"));
evaluationBillingRoutes.post(`${evaluatorPath}/pago/resolucion`, formLimit, change("evaluator", "resolve_refund"));
