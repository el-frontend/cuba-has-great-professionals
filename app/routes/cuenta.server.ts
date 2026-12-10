import { data, redirect } from "react-router";
import { isOperator, readActor, type Actor } from "../../workers/auth/actor.ts";
import { authBasePath, createAuth, isTrustedAuthOrigin } from "../../workers/auth/auth.ts";
import { accountPath, maximumPasswordLength, minimumPasswordLength, recoveryPath } from "../../workers/auth/policy.ts";
import { profileStorageScope } from "../../workers/modules/profiles/routes.ts";
import { readUrlEncodedForm } from "../form-data.server";
import { listOrganizations } from "../../workers/modules/companies/organizations.ts";
import { listThreads } from "../../workers/modules/contact/threads.ts";
import { listCandidateInvitations } from "../../workers/modules/evaluations/candidates.ts";
import { readOwnPortfolio } from "../../workers/modules/profiles/portfolio-review.ts";
import { organizationInvitation } from "./employer/invitation";

export const accountHeaders = {
  "Cache-Control": "private, no-store",
  // Las navegaciones POST conservan Origin y el referrer omite la URL de recuperación.
  "Referrer-Policy": "strict-origin",
};

export const accountViews = ["registro", "recuperar", "restablecer"] as const;
type AccountView = "acceso" | (typeof accountViews)[number];

const notices = {
  "revisa-correo": "Si la cuenta está pendiente de verificación, recibirás un enlace para confirmar tu correo. Si no lo recibes, inicia sesión para solicitar otro.",
  "correo-verificado": "Tu correo está verificado. Ya puedes iniciar sesión.",
  "verificacion-invalida": "El enlace de verificación ya no es válido. Inicia sesión con tu contraseña para solicitar otro.",
  "enlace-enviado": "Si existe una cuenta con ese correo, recibirás un enlace para restablecer la contraseña.",
  "enlace-invalido": "El enlace de recuperación ya no es válido.",
  "contraseña-actualizada": "Actualizaste tu contraseña. Ya puedes iniciar sesión con ella.",
  google: "No pudimos continuar con Google. Vuelve a intentarlo o entra con tu correo.",
} as const;
type Notice = keyof typeof notices;

async function accountOverview(env: Env, actor: Actor) {
  const [account, portfolio, organizations, conversations, evaluations] = await Promise.all([
    env.DB.prepare('SELECT name FROM "user" WHERE id=?').bind(actor.userId).first<{ name: string }>(),
    readOwnPortfolio(env, actor),
    listOrganizations(env, actor),
    listThreads(env, { kind: "professional", userId: actor.userId }),
    listCandidateInvitations(env, actor),
  ]);
  const recentConversation = conversations[0];
  const recentEvaluation = evaluations[0];
  return {
    name: account?.name ?? null,
    profileStatus: portfolio.draft ? portfolio.draft.eligible ? "Visible para empresas" : "Guardado" : null,
    portfolioPublished: !!portfolio.published,
    portfolioReview: portfolio.latest?.status ?? null,
    organizations: organizations.slice(0, 3).map(({ id, name, status }) => ({ id, name, status })),
    conversation: recentConversation
      ? { id: recentConversation.id, company: recentConversation.organizationName, status: recentConversation.status } : null,
    evaluation: recentEvaluation
      ? { id: recentEvaluation.id, company: recentEvaluation.companyName, vacancy: recentEvaluation.vacancy.title } : null,
  };
}

export async function loadAccount(env: Env, request: Request, view: string | undefined) {
  const currentView = view ?? "acceso";
  if (view && !accountViews.some((option) => option === view)) {
    throw data(null, { status: 404, headers: accountHeaders });
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const invitation = organizationInvitation(url.searchParams.get("invitacion"));
  if (currentView === "restablecer" && (!token || url.searchParams.has("error"))) {
    throw accountNotice("enlace-invalido");
  }

  const incomingNotice = url.searchParams.get("aviso");
  let notice = (Object.keys(notices) as Notice[]).find((option) => option === incomingNotice);
  if (notice === "correo-verificado" && url.searchParams.has("error")) notice = "verificacion-invalida";

  const actor = currentView === "acceso" ? await readActor(env, request.headers) : null;
  if (actor && invitation) throw redirect(`/organizaciones?invitacion=${invitation}`, { headers: accountHeaders });
  const [operator, draftScope, overview] = actor
    ? await Promise.all([isOperator(env, actor), profileStorageScope(actor.userId), accountOverview(env, actor)])
    : [false, null, null];
  return data({
    view: currentView as AccountView,
    email: actor?.email,
    operator,
    overview,
    draftScope,
    token: currentView === "restablecer" ? token : null,
    notice: notice ? notices[notice] : null,
    invitation,
    invalidRecovery: notice === "enlace-invalido",
  }, { headers: accountHeaders });
}

function accountLocation(notice: Notice, invitation?: string | null) {
  return `${accountPath}?${new URLSearchParams({ aviso: notice, ...(invitation ? { invitacion: invitation } : {}) })}`;
}

function accountNotice(notice: Notice, invitation?: string | null) {
  return redirect(accountLocation(notice, invitation), { headers: accountHeaders });
}

function failure(message: string, status: number, field?: "name" | "email" | "password" | "passwordConfirmation", email = "", name = "") {
  return data({ message, field, email, name }, { status, headers: accountHeaders });
}

const temporaryFailure = () => failure("Vuelve a intentarlo en unos minutos.", 503);

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export async function submitAccount(env: Env, ctx: ExecutionContext, request: Request) {
  if (!isTrustedAuthOrigin(env, request)) return failure("Esta solicitud debe hacerse desde Talento Cubano.", 403);

  const form = await readUrlEncodedForm(request);
  if (!form) return failure("Revisa los datos e inténtalo de nuevo.", 400);

  const intent = text(form, "intent");
  const invitation = organizationInvitation(text(form, "invitation"));
  const destination = invitation ? `/organizaciones?invitacion=${invitation}` : accountPath;
  const email = text(form, "email").trim();
  const name = text(form, "name").trim();
  const password = text(form, "password");
  if (["acceso", "registro", "recuperar"].includes(intent) && (!email || email.length > 254)) {
    return failure("Escribe un correo electrónico válido.", 400, "email", email, name);
  }
  if (intent === "registro" && (!name || name.length > 100)) {
    return failure("Escribe un nombre de 1 a 100 caracteres.", 400, "name", email, name);
  }
  if ((intent === "registro" || intent === "restablecer") &&
      (password.length < minimumPasswordLength || password.length > maximumPasswordLength)) {
    return failure(`Usa entre ${minimumPasswordLength} y ${maximumPasswordLength} caracteres.`, 400, "password", email, name);
  }
  if (intent === "registro" && password !== text(form, "passwordConfirmation")) {
    return failure("Las contraseñas no coinciden.", 400, "passwordConfirmation", email, name);
  }

  let endpoint: string;
  let payload: Record<string, string>;
  switch (intent) {
    case "acceso":
      endpoint = "/sign-in/email";
      payload = { email, password, callbackURL: accountLocation("correo-verificado", invitation) };
      break;
    case "registro":
      endpoint = "/sign-up/email";
      payload = { name, email, password, callbackURL: accountLocation("correo-verificado", invitation) };
      break;
    case "recuperar":
      endpoint = "/request-password-reset";
      payload = { email, redirectTo: recoveryPath };
      break;
    case "restablecer":
      endpoint = "/reset-password";
      payload = { token: text(form, "token"), newPassword: password };
      break;
    case "google":
      endpoint = "/sign-in/social";
      payload = { provider: "google", callbackURL: destination, errorCallbackURL: accountLocation("google", invitation) };
      break;
    case "salir":
      endpoint = "/sign-out";
      payload = {};
      break;
    default:
      return failure("Revisa los datos e inténtalo de nuevo.", 400);
  }

  const headers = new Headers(request.headers);
  headers.set("Content-Type", "application/json");
  headers.delete("Content-Length");
  const authRequest = new Request(new URL(`${authBasePath}${endpoint}`, env.APP_ORIGIN), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const response = await createAuth(env, ctx).handler(authRequest);

  if (response.status === 429) return failure("Has realizado varios intentos. Espera un momento e inténtalo de nuevo.", 429, undefined, email, name);
  if (response.status >= 500) return temporaryFailure();
  if (!response.ok) {
    const issue = await response.json<{ code?: string }>().catch(() => null);
    if (intent === "restablecer" && issue?.code === "INVALID_TOKEN") return accountNotice("enlace-invalido");
    if (issue?.code === "EMAIL_NOT_VERIFIED") {
      return failure("Confirma tu correo con el enlace de verificación que te enviamos.", 403, undefined, email);
    }
    if (issue?.code === "INVALID_EMAIL" || response.status === 400 && ["acceso", "registro", "recuperar"].includes(intent)) {
      return failure("Revisa el correo electrónico e inténtalo de nuevo.", 400, "email", email, name);
    }
    if (intent === "acceso") return failure("Revisa tu correo y contraseña e inténtalo de nuevo.", 401, undefined, email);
    if (intent === "google") return accountNotice("google", invitation);
    return failure("No pudimos completar la solicitud. Vuelve a intentarlo.", 400, undefined, email, name);
  }

  if (intent === "registro") return accountNotice("revisa-correo", invitation);
  if (intent === "recuperar") return accountNotice("enlace-enviado");
  if (intent === "restablecer") return accountNotice("contraseña-actualizada");

  const location = intent === "google" ? response.headers.get("Location") : intent === "acceso" ? destination : accountPath;
  if (!location) return accountNotice("google", invitation);
  const redirectHeaders = new Headers(accountHeaders);
  for (const cookie of response.headers.getSetCookie()) redirectHeaders.append("Set-Cookie", cookie);
  return redirect(location, { headers: redirectHeaders });
}
