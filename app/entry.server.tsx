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
  const page = context.staticHandlerContext.matches.at(-1);
  const handle = page && context.routeModules[page.route.id]?.handle;
  if (status >= 400 || (handle as { indexable?: boolean } | undefined)?.indexable !== true) {
    headers.set("X-Robots-Tag", "noindex");
  }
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

  if (status >= 400) headers.set("X-Robots-Tag", "noindex");
  return new Response(body, { status, headers });
}
