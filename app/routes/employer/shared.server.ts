import { data, redirect } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { api } from "../../../workers/api";
import { readActor } from "../../../workers/auth/actor";
import { isTrustedAuthOrigin } from "../../../workers/auth/auth";
import { cloudflareContext } from "../../worker-context.server";
import { readDirectoryForm } from "../directory/forms.server";

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "strict-origin",
};

type RequestArgs = ActionFunctionArgs | LoaderFunctionArgs;

export async function employerSession(args: RequestArgs, signInPath = "/cuenta") {
  const { env } = args.context.get(cloudflareContext);
  const actor = await readActor(env, args.request.headers);
  if (!actor) throw redirect(signInPath, { headers: privateHeaders });
  return actor;
}

export async function employerForm(args: ActionFunctionArgs) {
  if (args.request.method !== "POST" || !isTrustedAuthOrigin(args.context.get(cloudflareContext).env, args.request)) {
    throw data({ message: "Haz esta solicitud desde ElFrontend Talento." }, { status: 403, headers: privateHeaders });
  }
  const form = await readDirectoryForm(args.request);
  if (!form) throw data({ message: "Revisa los datos e inténtalo de nuevo." }, { status: 400, headers: privateHeaders });
  return form;
}

export function formValue(form: FormData, name: string) {
  return form.get(name)?.toString().trim() ?? "";
}

export class EmployerApiError extends Error {
  constructor(message: string, readonly status: number, readonly field?: string) {
    super(message);
  }
}

export async function employerApi<T>(
  args: RequestArgs, path: string, method = "GET", body?: unknown, idempotencyKey?: string,
): Promise<T> {
  const { env, ctx } = args.context.get(cloudflareContext);
  const headers = new Headers();
  const cookie = args.request.headers.get("Cookie");
  const origin = args.request.headers.get("Origin");
  // A server-rendered, read-only search is forwarded to the same-origin JSON endpoint.
  if (cookie) headers.set("Cookie", cookie);
  if (origin) headers.set("Origin", origin);
  else if (args.request.method === "GET" && method === "POST") headers.set("Origin", new URL(env.APP_ORIGIN).origin);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const response = await api.fetch(new Request(new URL(`/api${path}`, env.APP_ORIGIN), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), env, ctx);
  if (!response.ok) {
    const payload = await response.json() as { error?: { message?: string; field?: string } };
    throw new EmployerApiError(payload.error?.message ?? "Vuelve a intentarlo en unos minutos.", response.status, payload.error?.field);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function employerError(error: unknown) {
  if (error instanceof EmployerApiError)
    return data({ message: error.message, field: error.field }, { status: error.status, headers: privateHeaders });
  throw error;
}

export function organizationApiPath(id: string) {
  return `/empresas/${encodeURIComponent(id)}`;
}
