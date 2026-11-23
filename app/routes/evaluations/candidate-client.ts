export const candidateApi = (id: string) => `/api/evaluaciones/${encodeURIComponent(id)}/candidato`;

export class CandidateApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function candidateRequest<T>(path: string, body?: Record<string, unknown> | FormData, key?: string): Promise<T> {
  const headers = new Headers();
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (key) headers.set("Idempotency-Key", key);
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers,
    ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  if (!response.ok) {
    const payload = await response.json() as { error?: { message?: string } } | null;
    throw new CandidateApiError(payload?.error?.message ?? "Vuelve a intentarlo en unos minutos.", response.status);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
