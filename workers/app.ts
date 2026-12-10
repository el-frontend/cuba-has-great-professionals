import { createRequestHandler, RouterContextProvider } from "react-router";
import { cloudflareContext } from "../app/worker-context.server";
import { api } from "./api";
import { purgeClosedContributionContacts } from "./modules/directory/contributions";
import { purgeDetachedProfileCvs } from "./modules/profiles/cv";
import { dispatchMail } from "./operations/mail";
import { applyRetention } from "./modules/evaluations/retention";
import { purgeInvitationUsage } from "./modules/evaluations/invitations";

const handleDocument = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export function fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return Promise.resolve(api.fetch(request, env, ctx));
  }

  const context = new RouterContextProvider();
  context.set(cloudflareContext, { env, ctx });
  return handleDocument(request, context);
}

async function scheduled(_controller: ScheduledController, env: Env): Promise<void> {
  const now = new Date();
  const tasks = [
    { name: "mail", run: dispatchMail(env, now) },
    { name: "contribution_contacts", run: purgeClosedContributionContacts(env, now) },
    { name: "detached_cvs", run: purgeDetachedProfileCvs(env, now) },
    { name: "evaluation_invitation_usage", run: purgeInvitationUsage(env.DB, now) },
    { name: "evaluation_retention", run: applyRetention(env, now,
      "EVALUATION_RETENTION_ENABLED" in env && env.EVALUATION_RETENTION_ENABLED === "true") },
  ];
  const results = await Promise.allSettled(tasks.map(({ run }) => run));
  const failed = tasks.filter((_, index) => results[index].status === "rejected").map(({ name }) => name);
  if (failed.length) {
    console.error({ event: "scheduled_maintenance_failed", tasks: failed });
    throw new Error("Scheduled maintenance failed");
  }
}

export default { fetch, scheduled } satisfies ExportedHandler<Env>;
