import type { APIRequestContext } from "@playwright/test";

export const fixtureOrigin = "http://127.0.0.1:4173";
export const fixturePassword = "Prueba-local-ElFrontend-01!";

export const fixtureAccounts = {
  professional: { id: "10000000-0000-4000-8000-000000000001", email: "profesional@example.test", name: "Profesional de prueba" },
  "cv-owner": { id: "10000000-0000-4000-8000-000000000002", email: "cv@example.test", name: "Titular de prueba" },
  employer: { id: "10000000-0000-4000-8000-000000000004", email: "empresa@example.test", name: "Empresa de prueba" },
  "search-talent": { id: "10000000-0000-4000-8000-000000000005", email: "talento@example.test", name: "Talento de prueba" },
  "evaluation-talent": { id: "10000000-0000-4000-8000-000000000006", email: "evaluacion@example.test", name: "Candidata de evaluación" },
  "public-talent": { id: "10000000-0000-4000-8000-000000000007", email: "portafolio@example.test", name: "Portafolio de prueba" },
  operator: { id: "10000000-0000-4000-8000-000000000003", email: "operacion@example.test", name: "Operación de prueba" },
};

export async function loginAs(request: APIRequestContext, role: keyof typeof fixtureAccounts) {
  // Each browser context represents a distinct client in the local Worker.
  const [first, second] = crypto.getRandomValues(new Uint16Array(2));
  const clientIp = `2001:db8:${first.toString(16)}:${second.toString(16)}::1`;
  const response = await request.post("/api/auth/sign-in/email", {
    data: { email: fixtureAccounts[role].email, password: fixturePassword },
    headers: { Origin: fixtureOrigin, "CF-Connecting-IP": clientIp },
  });
  if (!response.ok()) throw new Error(`No se pudo autenticar el usuario de prueba (${response.status()})`);
}
