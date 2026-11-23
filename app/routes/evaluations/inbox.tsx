import type { Route } from "./+types/inbox";
import { ActionLink } from "../employer/ui";
import { api, apiError, evaluationHeaders, session, view } from "./shared.server";
import { CaseList, EvaluationFrame, Panel } from "./ui";
import type { CaseListItem } from "./types";

export const headers = () => evaluationHeaders;
export { EmployerErrorPage as ErrorBoundary } from "../employer/ui";
export async function loader(args: Route.LoaderArgs) {
  await session(args);
  try {
    const { invitations } = await api<{ invitations: (CaseListItem & { vacancy?: { title: string } })[] }>(args, "/evaluaciones/candidato");
    return view({ items: invitations.map((item) => ({ ...item, vacancyTitle: item.vacancyTitle ?? item.vacancy?.title ?? "Vacante" })) });
  } catch (error) { throw apiError(error); }
}

export default function Inbox({ loaderData }: Route.ComponentProps) {
  return <EvaluationFrame title="Mis evaluaciones" nav={<ActionLink variant="quiet" to="/perfil">Mi perfil profesional</ActionLink>} single>
    <Panel title="Tus invitaciones y evaluaciones"><CaseList base="/evaluaciones" items={loaderData.items} /></Panel>
  </EvaluationFrame>;
}
