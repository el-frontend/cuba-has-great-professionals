import type { Route } from "./+types/company-link";
import { next } from "./shared.server";

export function loader({ params, request }: Route.LoaderArgs) {
  const base = `/organizaciones/${encodeURIComponent(params.orgId)}/evaluaciones`;
  const selected = params.caseId ? `/${encodeURIComponent(params.caseId)}` : "";
  return next(base + selected + new URL(request.url).search);
}
