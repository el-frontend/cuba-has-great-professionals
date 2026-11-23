import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { readActor } from "../../auth/actor.ts";
import { isTrustedAuthOrigin } from "../../auth/auth.ts";
import { problem } from "../../http/problem.ts";
import { companyUnauthenticated } from "../companies/access.ts";
import { requireCaseAccess } from "./access.ts";
import { linkCandidateAccount, listCandidateInvitations, reissueInvitation, respondToInvitation } from "./candidates.ts";
import { requireCommandKey } from "./commands.ts";
import { caseSessionCookie, redeemInvite, requestReaccess } from "./invitations.ts";
import { evaluationProblem, invalid, missing } from "./model.ts";

type Bindings = { Bindings: Env };
const candidatePath = "/evaluaciones/:caseId/candidato";
const expectedVersion = z.number().int().positive();
const commandInput = z.strictObject({ expectedVersion });
const responseInput = commandInput.extend({ response: z.enum(["accept", "decline"]) });
const exchangeInput = z.strictObject({ token: z.string().min(1).max(128) });
const reaccessInput = z.strictObject({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) });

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
  maxSize: 4 * 1024,
  onError: () => problem(413, "body_too_large", "El formulario supera el tamaño permitido."),
});

async function jsonInput<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") throw invalid();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw invalid();
  return parsed.data;
}

export const candidateRoutes = new Hono<Bindings>();
export const operationInvitationRoutes = new Hono<Bindings>();
candidateRoutes.onError(evaluationProblem);
operationInvitationRoutes.onError(evaluationProblem);

candidateRoutes.get("/evaluaciones/candidato", privateHeaders, async (c) => {
  const actor = await readActor(c.env, c.req.raw.headers);
  if (!actor) throw companyUnauthenticated();
  return c.json({ invitations: await listCandidateInvitations(c.env, actor) });
});

candidateRoutes.post(`${candidatePath}/verificar`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const caseId = c.req.param("caseId");
  const { token } = await jsonInput(c.req.raw, exchangeInput);
  const session = await redeemInvite(c.env, caseId, token, new Date());
  if (!session) throw missing("Este enlace ya no está disponible. Puedes solicitar un nuevo acceso.");
  c.header("Set-Cookie", caseSessionCookie(caseId, session.sessionToken));
  return c.json({ expiresAt: session.expiresAt });
});

candidateRoutes.post(`${candidatePath}/respuesta`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "candidate");
  const { response, expectedVersion } = await jsonInput(c.req.raw, responseInput);
  return c.json(await respondToInvitation(c.env, access, response, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key"))));
});

candidateRoutes.post(`${candidatePath}/reacceso`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const { email } = await jsonInput(c.req.raw, reaccessInput);
  await requestReaccess(c.env, c.req.param("caseId"), email, c.req.header("CF-Connecting-IP") ?? "unknown");
  return c.json({ accepted: true }, 202);
});

candidateRoutes.post(`${candidatePath}/vincular`, privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const caseId = c.req.param("caseId");
  const headers = c.req.raw.headers;
  const access = await requireCaseAccess(c.env, headers, caseId, "candidate");
  const actor = (access.audience === "candidate" ? access.actor : null) ?? await readActor(c.env, headers);
  if (!actor) throw missing();
  const { expectedVersion } = await jsonInput(c.req.raw, commandInput);
  const receipt = await linkCandidateAccount(c.env, access, actor, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key")));
  c.header("Set-Cookie", caseSessionCookie(caseId, "", 0));
  return c.json(receipt);
});

operationInvitationRoutes.post("/operaciones/evaluaciones/:caseId/reenviar", privateHeaders, sameOrigin, jsonLimit, async (c) => {
  const access = await requireCaseAccess(c.env, c.req.raw.headers, c.req.param("caseId"), "evaluator");
  const { expectedVersion } = await jsonInput(c.req.raw, commandInput);
  return c.json(await reissueInvitation(c.env, access, expectedVersion, requireCommandKey(c.req.header("Idempotency-Key"))));
});
