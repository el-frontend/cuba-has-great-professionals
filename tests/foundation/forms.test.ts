import { expect, it } from "vitest";
import { readUrlEncodedForm } from "../../app/form-data.server";

const contentType = { "Content-Type": "application/x-www-form-urlencoded" };

it("lee formularios del navegador con caracteres Unicode y campos repetidos", async () => {
  const request = new Request("https://example.test/cuenta", {
    method: "POST", headers: contentType,
    body: "name=Ana+Mar%C3%ADa&intent=registro&tag=uno&tag=dos",
  });
  const form = await readUrlEncodedForm(request);
  expect(form?.get("name")).toBe("Ana María");
  expect(form?.getAll("tag")).toEqual(["uno", "dos"]);
});

it("aplica el límite al flujo aunque no llegue Content-Length", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(65_536));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  });
  const request = new Request("https://example.test/cuenta", { method: "POST", headers: contentType, body });
  expect(request.headers.has("Content-Length")).toBe(false);
  await expect(readUrlEncodedForm(request)).resolves.toBeNull();
  expect(cancelled).toBe(true);
});
