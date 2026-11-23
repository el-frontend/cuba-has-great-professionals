import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import { isRouteErrorResponse, ServerRouter, type EntryContext } from "react-router";

export const streamTimeout = 5_000;

export function handleError(error: unknown, { request }: { request: Request }) {
  if (request.signal.aborted || (isRouteErrorResponse(error) && error.status < 500)) {
    return;
  }

  console.error({ event: "document_error", status: 500 });
}

export default async function handleRequest(
  request: Request,
  status: number,
  headers: Headers,
  context: EntryContext,
) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  if (request.method === "HEAD") {
    return new Response(null, { status, headers });
  }

  let shellRendered = false;
  const body = await renderToReadableStream(
    <ServerRouter context={context} url={request.url} />,
    {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(streamTimeout + 1_000)]),
      onError(error: unknown) {
        status = 500;
        if (shellRendered) {
          handleError(error, { request });
        }
      },
    },
  );
  shellRendered = true;

  if (isbot(request.headers.get("user-agent")) || context.isSpaMode) {
    await body.allReady;
  }

  return new Response(body, { status, headers });
}
