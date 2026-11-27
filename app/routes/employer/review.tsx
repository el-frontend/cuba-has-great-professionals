import { EditorialResult } from "../../components/editorial/cards";
import { data, Form, redirect } from "react-router";
import type { OrganizationForReview } from "../../../workers/modules/companies/organizations";
import { Card, EmptyState, Notice, TextAreaField, TextField } from "../../components/ui";
import type { Route } from "./+types/review";
import { employerApi, employerError, employerForm, employerSession, formValue, privateHeaders } from "./shared.server";
import { EmployerSection, OrganizationBadge, SubmitButton } from "./ui";

const path = "/admin/empresas";
const apiPath = "/operaciones/empresas";

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  try {
    const { organizations } = await employerApi<{ organizations: OrganizationForReview[] }>(args, apiPath);
    const selected = new URL(args.request.url).searchParams.get("empresa");
    const organization = organizations.find(entry => entry.id === selected);
    if (selected && !organization) throw data({ message: "No encontramos la empresa." }, { status: 404, headers: privateHeaders });
    return data({ organizations, organization, saved: new URL(args.request.url).searchParams.get("guardada") === "1" }, { headers: privateHeaders });
  } catch (error) {
    throw employerError(error);
  }
}

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  await employerSession(args);
  const id = encodeURIComponent(formValue(form, "orgId"));
  const directoryId = formValue(form, "directoryId");
  try {
    await employerApi(args, `${apiPath}/${id}/estado`, "PATCH", {
      status: formValue(form, "intent"),
      revision: Number(formValue(form, "revision")),
      reason: formValue(form, "reason"),
      directoryId: directoryId || null,
    });
    return redirect(`${path}?empresa=${id}&guardada=1`, { headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

const labels = { pending: "Pendiente", verified: "Verificada", suspended: "Suspendida" };

export default function CompanyReview({ loaderData: { organizations, organization, saved }, actionData }: Route.ComponentProps) {
  const heading = "Verificación de empresas";
  if (!organization) return <EmployerSection title={heading}
    intro="Comprueba el dominio y la relación de la cuenta que solicitó acceso con la empresa.">
    <Card as="section" className="editorial-panel" aria-labelledby="company-review-list">
      <h2 id="company-review-list">Solicitudes de verificación</h2>
      {organizations.length ? <ul className="editorial-results">{organizations.map(entry =>
        <EditorialResult key={entry.id} to={`${path}?empresa=${encodeURIComponent(entry.id)}`} label={entry.name}
          description={`${entry.domain} · ${entry.countryCode}`} status={labels[entry.status]}
          tone={entry.status === "verified" ? "success" : "muted"} />)}
      </ul> : <EmptyState title="Sin empresas para revisar" description="Aquí aparecerán las solicitudes de verificación." />}
    </Card>
  </EmployerSection>;

  const detailPath = `${path}?empresa=${encodeURIComponent(organization.id)}`;
  return <EmployerSection title={heading} detail={organization.name}
    intro={`${organization.domain} · ${organization.countryCode}`}>
    {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
    {saved && <Notice tone="success">Guardaste la decisión de verificación.</Notice>}
    <div className="editorial-columns">
      <Card as="section" className="editorial-panel" aria-labelledby="company-details">
        <h2 id="company-details">Datos de la organización</h2>
        <dl className="editorial-summary">
          <div><dt>Estado</dt><dd><OrganizationBadge status={organization.status} /></dd></div>
          <div><dt>Dominio</dt><dd>{organization.domain}</dd></div>
          <div><dt>Correo corporativo</dt><dd>{organization.contactEmail}</dd></div>
          {organization.applicant && <div><dt>Solicitó acceso</dt><dd>{organization.applicant.name} · {organization.applicant.email}</dd></div>}
          {organization.reviewReason && <div><dt>Motivo de la decisión</dt><dd>{organization.reviewReason}</dd></div>}
        </dl>
        {organization.modalities.length > 0 && (
          <ul className="employer-list">
            {organization.modalities.map((mode) => <li key={mode.kind}>
              <strong>{mode.kind === "remote_cuba" ? "Remoto desde Cuba" : "Patrocinio de visa"}</strong>
              {mode.destinationCountries.length > 0 && <> · {mode.destinationCountries.join(", ")}</>}
              {mode.conditions && <p>{mode.conditions}</p>}
            </li>)}
          </ul>
        )}
      </Card>
      <Card as="section" className="editorial-panel" aria-labelledby="company-decision">
        <h2 id="company-decision">Decisión de verificación</h2>
        <Form method="post" action={detailPath} className="employer-form" aria-label={`Revisar ${organization.name}`}>
          <input type="hidden" name="orgId" value={organization.id} />
          <input type="hidden" name="revision" value={organization.revision} />
          <TextAreaField label="Motivo visible para la empresa" name="reason" maxLength={500} required />
          <TextField label="Identificador de la ficha del directorio" name="directoryId" maxLength={80} defaultValue={organization.directoryId ?? ""} />
          <div className="te-tag-row">
            <SubmitButton name="intent" value="verified">{organization.status === "verified" ? "Actualizar verificación" : "Verificar empresa"}</SubmitButton>
            {organization.status !== "suspended" && <SubmitButton variant="secondary" name="intent" value="suspended">Suspender acceso</SubmitButton>}
          </div>
        </Form>
      </Card>
    </div>
  </EmployerSection>;
}
