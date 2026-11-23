import { data, redirect } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { EmployerApiError, employerApi, employerForm, employerSession, formValue } from "../employer/shared.server";

// Native POST navigation preserves Origin with this policy without disclosing the case path.
export const evaluationHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "strict-origin" };
export const candidateHeaders = { ...evaluationHeaders, "Referrer-Policy": "no-referrer" };

export async function session(args: LoaderFunctionArgs | ActionFunctionArgs) {
  return employerSession(args);
}

export const api = employerApi;
export const field = formValue;
export const form = employerForm;

export function apiError(error: unknown) {
  if (!(error instanceof EmployerApiError)) throw error;
  return data({ message: error.message }, { status: error.status, headers: evaluationHeaders });
}

export function fail(message: string) {
  return data({ message }, { status: 400, headers: evaluationHeaders });
}
export function next(path: string) {
  return redirect(path, { status: 303, headers: evaluationHeaders });
}
export function view<T>(value: T, headers = evaluationHeaders) { return data(value, { headers }); }

export async function optional<T>(request: Promise<T>): Promise<T | null> {
  try { return await request; }
  catch (error) {
    if (error instanceof EmployerApiError && error.status === 404) return null;
    throw error;
  }
}

export function command(request: FormData) {
  const raw = field(request, "version");
  const key = field(request, "key");
  const version = Number(raw);
  if (!key || !Number.isSafeInteger(version) || version < 1) return null;
  return { key, body: { expectedVersion: version } };
}
export const lines = (value: string) => value.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
