import { data, Form, redirect } from "react-router";
import type { Route } from "./+types/organizations";
import { EmptyState, Notice, TextAreaField, TextField } from "../../components/ui";
import type { Organization } from "../../../workers/modules/companies/organizations";
import { employerApi, employerError, employerForm, employerSession, formValue, privateHeaders } from "./shared.server";
import { ActionLink, EmployerSection, OrganizationBadge, SubmitButton } from "./ui";
import { organizationInvitation } from "./invitation";

export async function loader(args: Route.LoaderArgs) {
  const invitation = organizationInvitation(new URL(args.request.url).searchParams.get("invitacion"));
  await employerSession(args, invitation ? `/cuenta?invitacion=${invitation}` : "/cuenta");
  const { organizations } = await employerApi<{ organizations: Organization[] }>(args, "/empresas");
  return data({ organizations, invitation }, { headers: privateHeaders });
}

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  const invitation = organizationInvitation(formValue(form, "invitation"));
  await employerSession(args, invitation ? `/cuenta?invitacion=${invitation}` : "/cuenta");
  try {
    if (form.get("intent") === "accept" && invitation) {
      const { orgId } = await employerApi<{ orgId: string }>(args, `/empresas/invitaciones/${invitation}/aceptar`, "POST");
      return redirect(`/organizaciones/${orgId}`, { headers: privateHeaders });
    }
    if (form.get("intent") !== "create")
      return data({ message: "Revisa la invitación y vuelve a intentarlo.", field: undefined }, { status: 400, headers: privateHeaders });

    const modalities = [];
    if (form.has("remote")) modalities.push({ kind: "remote_cuba", status: "pending", conditions: formValue(form, "remoteConditions"), destinationCountries: [] });
    if (form.has("visa")) {
      const destinationCountries = formValue(form, "destinations").split(/[\s,]+/).filter(Boolean).map((item) => item.toUpperCase());
      modalities.push({ kind: "visa_sponsorship", status: "pending", conditions: formValue(form, "visaConditions"), destinationCountries });
    }
    const { organization } = await employerApi<{ organization: Organization }>(args, "/empresas", "POST", {
      name: formValue(form, "name"),
      domain: formValue(form, "domain"),
      countryCode: formValue(form, "countryCode").toUpperCase(),
      contactEmail: formValue(form, "contactEmail"),
      modalities,
    });
    return redirect(`/organizaciones/${organization.id}`, { headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function Organizations({ loaderData, actionData }: Route.ComponentProps) {
  const { organizations, invitation } = loaderData;
  return (
    <EmployerSection title="Mis organizaciones" intro="Registra tu empresa y, una vez verificada, explora portafolios y contacta al talento directamente.">
      <div className="employer-stack">
        {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
        {invitation && (
          <section className="employer-panel">
            <h2>Invitación a una empresa</h2>
            <p>Acepta desde la cuenta que recibió la invitación.</p>
            <Form method="post" action="/organizaciones" aria-label="Aceptar invitación">
              <input type="hidden" name="invitation" value={invitation} />
              <SubmitButton name="intent" value="accept">Aceptar invitación</SubmitButton>
            </Form>
          </section>
        )}
        <div className="employer-grid">
          <section className="employer-panel">
            <h2>Tus empresas</h2>
            {organizations.length > 0 ? (
              <ul className="employer-list">
                {organizations.map((organization) => (
                  <li key={organization.id} className="employer-between">
                    <ActionLink to={`/organizaciones/${organization.id}`}>{organization.name}</ActionLink>
                    <OrganizationBadge status={organization.status} />
                  </li>
                ))}
              </ul>
            ) : <EmptyState title="Todavía no tienes una empresa registrada" description="Completa el formulario para solicitar la verificación." />}
          </section>
          <section className="employer-panel">
            <h2 id="register-organization">Registrar una empresa</h2>
            <Form method="post" action="/organizaciones" aria-labelledby="register-organization" className="employer-form">
              <TextField label="Nombre de la empresa" name="name" autoComplete="organization" maxLength={120} required />
              <TextField label="Dominio" name="domain" placeholder="miempresa.com" autoCapitalize="none" spellCheck={false} maxLength={253} required />
              <TextField label="País (código de dos letras)" name="countryCode" description="Por ejemplo, ES o MX." pattern="[a-zA-Z]{2}" autoComplete="country" maxLength={2} required />
              <TextField label="Correo empresarial" name="contactEmail" type="email" autoComplete="email" maxLength={254} required />
              <fieldset>
                <legend>Modalidades</legend>
                <label className="employer-check"><input type="checkbox" name="remote" /> Remoto desde Cuba</label>
                <TextAreaField label="Condiciones de trabajo remoto" name="remoteConditions" maxLength={500} />
                <label className="employer-check"><input type="checkbox" name="visa" /> Patrocinio de visa</label>
                <TextField label="Países de destino" name="destinations" description="Separa los códigos con comas. Ejemplo, ES, MX." maxLength={120} />
                <TextAreaField label="Condiciones de patrocinio" name="visaConditions" maxLength={500} />
              </fieldset>
              <SubmitButton name="intent" value="create">Solicitar verificación</SubmitButton>
            </Form>
          </section>
        </div>
      </div>
    </EmployerSection>
  );
}
