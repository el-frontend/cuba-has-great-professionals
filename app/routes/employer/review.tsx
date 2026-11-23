import { data, Form, redirect } from "react-router";
import type { OrganizationForReview } from "../../../workers/modules/companies/organizations";
import { EmptyState, Notice, TextAreaField, TextField } from "../../components/ui";
import type { Route } from "./+types/review";
import { employerApi, employerError, employerForm, employerSession, formValue, privateHeaders } from "./shared.server";
import { EmployerSection, OrganizationBadge, SubmitButton } from "./ui";

const path = "/admin/empresas";
const apiPath = "/operaciones/empresas";

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  try {
    return data(await employerApi<{ organizations: OrganizationForReview[] }>(args, apiPath), { headers: privateHeaders });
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
    return redirect(path, { headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function CompanyReview({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <EmployerSection title="Verificar empresas" intro="Revisa la relación entre la empresa, su dominio y la cuenta que pidió acceso.">
      <div className="employer-stack">
        {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
        {loaderData.organizations.length === 0 && <EmptyState title="Sin empresas para revisar" description="Aquí aparecerán las solicitudes de verificación." />}
        {loaderData.organizations.map((organization) => (
          <section className="employer-panel" key={organization.id}>
            <div className="employer-between"><h2>{organization.name}</h2><OrganizationBadge status={organization.status} /></div>
            <p className="employer-meta">{organization.domain} · {organization.contactEmail} · {organization.countryCode}</p>
            {organization.applicant && <p>Solicitó acceso {organization.applicant.name} · {organization.applicant.email}</p>}
            {organization.modalities.length > 0 && (
              <ul className="employer-list">
                {organization.modalities.map((mode) => <li key={mode.kind}>
                  <strong>{mode.kind === "remote_cuba" ? "Remoto desde Cuba" : "Patrocinio de visa"}</strong>
                  {mode.destinationCountries.length > 0 && <> · {mode.destinationCountries.join(", ")}</>}
                  {mode.conditions && <p>{mode.conditions}</p>}
                </li>)}
              </ul>
            )}
            {organization.reviewReason && <p>{organization.reviewReason}</p>}
            <Form method="post" action={path} className="employer-form" aria-label={`Revisar ${organization.name}`}>
              <input type="hidden" name="orgId" value={organization.id} />
              <input type="hidden" name="revision" value={organization.revision} />
              <TextAreaField label="Motivo visible para la empresa" name="reason" maxLength={500} required />
              <TextField label="Identificador de la ficha del directorio" name="directoryId" maxLength={80} defaultValue={organization.directoryId ?? ""} />
              <div className="te-tag-row">
                <SubmitButton name="intent" value="verified">{organization.status === "verified" ? "Actualizar verificación" : "Verificar empresa"}</SubmitButton>
                {organization.status !== "suspended" && <SubmitButton variant="secondary" name="intent" value="suspended">Suspender acceso</SubmitButton>}
              </div>
            </Form>
          </section>
        ))}
      </div>
    </EmployerSection>
  );
}
