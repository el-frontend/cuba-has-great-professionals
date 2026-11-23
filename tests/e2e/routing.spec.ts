import { expect, test } from "@playwright/test";

test("sirve la portada de ElFrontend en el HTML inicial", async ({ request }) => {
  const response = await request.get("/");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toContain("<title>ElFrontend Talento</title>");
});

test("conserva las cabeceras HTML en HEAD", async ({ request }) => {
  const response = await request.head("/");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toBe("");
});
