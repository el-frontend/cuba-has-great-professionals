import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api } from "../../workers/api";

describe("enrutado de la API", () => {
  it("responde a GET /api/health", async () => {
    const response = await api.request("/api/health", {}, env);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("usa el formato de error de la API para rutas desconocidas", async () => {
    const response = await api.request("/api/missing", {}, env);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "not_found" },
    });
  });
});
