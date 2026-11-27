import { EditorialResult } from "../../components/editorial/cards";
import { data, Form, redirect } from "react-router";
import { Card, Badge, EmptyState, Notice, TextAreaField } from "../../components/ui";
import type { Message, ContactReport } from "../../../workers/modules/contact/threads";
import type { Route } from "./+types/contact-review";
import { Transcript } from "./contact-ui";
import { employerApi, employerError, employerForm, employerSession, formValue, privateHeaders } from "./shared.server";
import { EmployerSection, SubmitButton } from "./ui";

const path = "/admin/contactos";
const api = "/operaciones/reportes-contacto";
const statuses = { pending: "Pendiente", resolved: "Resuelto", suspended: "Empresa suspendida" };

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  try {
    const { reports } = await employerApi<{ reports: ContactReport[] }>(args, api);
    const selected = new URL(args.request.url).searchParams.get("reporte");
    const detail = selected
      ? await employerApi<{ report: ContactReport; messages: Message[] }>(args, `${api}/${encodeURIComponent(selected)}`)
      : null;
    return data({ reports, detail }, { headers: privateHeaders });
  } catch (error) { throw employerError(error); }
}

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  await employerSession(args);
  const id = encodeURIComponent(formValue(form, "reportId"));
  try {
    await employerApi(args, `${api}/${id}`, "PATCH", { action: formValue(form, "intent"), reason: formValue(form, "reason") });
    return redirect(`${path}?reporte=${id}`, { headers: privateHeaders });
  } catch (error) { return employerError(error); }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function ContactReview({ loaderData, actionData }: Route.ComponentProps) {
  const { reports, detail } = loaderData;
  return (
    <EmployerSection title="Reportes de contacto" detail={detail?.report.organizationName}
      intro={detail ? "Revisa el motivo y los mensajes antes de registrar una decisión." : "Consulta las conversaciones reportadas y registra una resolución."}>
      {!detail ? <Card className="editorial-panel" as="section" aria-labelledby="contact-reports-heading">
        <h2 id="contact-reports-heading">Reportes recibidos</h2>
        {reports.length ? <ul className="editorial-results">
          {reports.map(report => <EditorialResult key={report.id} to={`${path}?reporte=${report.id}`}
            label={report.organizationName} description={`Reporte #${report.id.slice(0, 8)}`}
            status={statuses[report.status]} tone={report.status === "pending" ? "muted" : "neutral"} />)}
        </ul> : <EmptyState title="Sin reportes" description="Las conversaciones reportadas aparecerán aquí." />}
      </Card> : (
        <div className="editorial-columns">
          <Card className="employer-panel">
            <h2>Conversación reportada</h2>
            <Transcript thread={detail.report} messages={detail.messages} />
          </Card>
          <Card className="employer-panel">
            <h2>Detalle del reporte</h2>
            <div className="te-tag-row"><Badge tone="muted">{statuses[detail.report.status]}</Badge></div>
            <p>{detail.report.reason}</p>
            {detail.report.reviewReason && <p>{detail.report.reviewReason}</p>}
            {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
            {detail.report.status === "pending" && (
              <Form method="post" action={`${path}?reporte=${detail.report.id}`} className="employer-form" aria-label="Resolver reporte">
                <input type="hidden" name="reportId" value={detail.report.id} />
                <TextAreaField label="Motivo interno de la decisión" name="reason" maxLength={1000} required />
                <div className="te-tag-row">
                  <SubmitButton name="intent" value="resolve">Marcar resuelto</SubmitButton>
                  <SubmitButton variant="secondary" name="intent" value="suspend">Suspender empresa</SubmitButton>
                </div>
              </Form>
            )}
          </Card>
        </div>
      )}
    </EmployerSection>
  );
}
