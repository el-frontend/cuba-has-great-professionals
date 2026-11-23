import { Hono } from "hono";
import { createAuth, isTrustedAuthOrigin } from "./auth/auth.ts";
import { problem } from "./http/problem.ts";
import { directoryRoutes } from "./modules/directory/routes.ts";
import { profileRoutes } from "./modules/profiles/routes.ts";
import { companyRoutes } from "./modules/companies/http.ts";
import { vacancyRoutes } from "./modules/companies/vacancies-http.ts";
import { searchRoutes } from "./modules/search/http.ts";
import { contactRoutes } from "./modules/contact/http.ts";
import { evaluationCaseRoutes } from "./modules/evaluations/cases-http.ts";
import { candidateRoutes, operationInvitationRoutes } from "./modules/evaluations/candidate-http.ts";
import { evaluationBillingRoutes } from "./modules/evaluations/billing-http.ts";
import { evaluationInterviewRoutes } from "./modules/evaluations/interview-http.ts";
import { evaluationReportRoutes } from "./modules/evaluations/report-http.ts";

export const api = new Hono<{ Bindings: Env }>().basePath("/api");

api.get("/health", (c) => c.json({ ok: true }));

api.on(["GET", "POST"], ["/auth", "/auth/*"], async (c) => {
  if (c.req.method === "POST" && !isTrustedAuthOrigin(c.env, c.req.raw)) {
    return problem(403, "forbidden", "Esta solicitud debe hacerse desde ElFrontend Talento.");
  }

  const response = await createAuth(c.env, c.executionCtx).handler(c.req.raw);
  if (response.status >= 500) {
    return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
  }
  if (response.status >= 400) {
    const errors = {
      401: ["unauthenticated", "Inicia sesión para continuar."],
      403: ["forbidden", "No pudimos autorizar esta solicitud."],
      404: ["not_found", "No encontramos este recurso."],
      409: ["conflict", "Vuelve a cargar la página e inténtalo de nuevo."],
      429: ["rate_limited", "Has realizado varios intentos. Espera un momento e inténtalo de nuevo."],
    } as const;
    const status = response.status as keyof typeof errors;
    const details = errors[status];
    const result = details
      ? problem(status, details[0], details[1])
      : problem(400, "invalid_input", "Revisa los datos e inténtalo de nuevo.");
    const retryAfter = response.headers.get("Retry-After");
    if (retryAfter) result.headers.set("Retry-After", retryAfter);
    return result;
  }

  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(response.body, { status: response.status, headers });
});

api.route("/", directoryRoutes);
api.route("/", profileRoutes);
api.route("/", companyRoutes);
api.route("/", vacancyRoutes);
api.route("/", searchRoutes);
api.route("/", contactRoutes);
api.route("/", evaluationCaseRoutes);
api.route("/", candidateRoutes);
api.route("/", operationInvitationRoutes);
api.route("/", evaluationBillingRoutes);
api.route("/", evaluationInterviewRoutes);
api.route("/", evaluationReportRoutes);

api.notFound(() => problem(404, "not_found", "No encontramos este recurso."));

api.onError(() => {
  console.error({ event: "api_error", status: 503 });
  return problem(503, "temporarily_unavailable", "Vuelve a intentarlo en unos minutos.");
});
