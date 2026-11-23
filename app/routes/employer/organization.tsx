import { data, Form, redirect } from "react-router";
import type { OrganizationInvite, OrganizationMember, OrganizationMembership } from "../../../workers/modules/companies/organizations";
import { Notice, TextField } from "../../components/ui";
import type { Route } from "./+types/organization";
import { employerApi, employerError, employerForm, employerSession, formValue, organizationApiPath, privateHeaders } from "./shared.server";
import { ActionLink, EmployerNav, EmployerSection, OrganizationBadge, SubmitButton } from "./ui";

type Members = { members: OrganizationMember[]; invitations: OrganizationInvite[] };

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  const path = organizationApiPath(args.params.orgId);
  try {
    const { organization } = await employerApi<{ organization: OrganizationMembership }>(args, path);
    const team = organization.role === "owner" ? await employerApi<Members>(args, `${path}/miembros`) : null;
    return data({ organization, team, invited: new URL(args.request.url).searchParams.has("invitacion-enviada") }, { headers: privateHeaders });
  } catch (error) {
    throw employerError(error);
  }
}

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  await employerSession(args);
  const path = `${organizationApiPath(args.params.orgId)}/miembros`;
  const location = `/organizaciones/${args.params.orgId}`;
  try {
    switch (form.get("intent")) {
      case "invite":
        await employerApi(args, `${path}/invitaciones`, "POST", { email: formValue(form, "email") });
        return redirect(`${location}?invitacion-enviada`, { headers: privateHeaders });
      case "remove":
        await employerApi(args, `${path}/${encodeURIComponent(formValue(form, "userId"))}`, "DELETE");
        return redirect(location, { headers: privateHeaders });
      default:
        return data({ message: "Elige una acción válida.", field: undefined }, { status: 400, headers: privateHeaders });
    }
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function OrganizationRoute({ loaderData, actionData }: Route.ComponentProps) {
  const { organization, team, invited } = loaderData;
  const path = `/organizaciones/${organization.id}`;
  return (
    <EmployerSection title={organization.name}
      header={organization.status === "verified"
        ? <EmployerNav orgId={organization.id} name={organization.name} />
        : <div className="te-tag-row">
          <ActionLink variant="quiet" to="/organizaciones">Mis organizaciones</ActionLink>
          {organization.status === "suspended" && <ActionLink to={`${path}/contactos`}>Historial de conversaciones</ActionLink>}
        </div>}>
      <div className="employer-stack">
        {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
        {invited && <Notice tone="success">Registramos la invitación y programamos el aviso por correo.</Notice>}
        <div className="employer-grid">
          <section className="employer-panel">
            <div className="employer-between"><h2>Verificación</h2><OrganizationBadge status={organization.status} /></div>
            {organization.status === "pending" && <p>ElFrontend está revisando el dominio y la relación de tu cuenta con la empresa.</p>}
            {organization.reviewReason && <p>{organization.reviewReason}</p>}
            <dl className="employer-details">
              <div><dt>Dominio</dt><dd>{organization.domain}</dd></div>
              <div><dt>País</dt><dd>{organization.countryCode}</dd></div>
              <div><dt>Contacto empresarial</dt><dd>{organization.contactEmail}</dd></div>
              {organization.modalities.map((mode) => (
                <div key={mode.kind}>
                  <dt>{mode.kind === "remote_cuba" ? "Remoto desde Cuba" : "Patrocinio de visa"}</dt>
                  <dd>{mode.status === "confirmed" ? "Confirmada" : "Pendiente de confirmar"}</dd>
                  {mode.conditions && <dd>{mode.conditions}</dd>}
                  {mode.destinationCountries.length > 0 && <dd>{mode.destinationCountries.join(", ")}</dd>}
                </div>
              ))}
            </dl>
            {organization.status === "verified" && (
              <div className="te-tag-row">
                <ActionLink variant="primary" to={`${path}/talento`}>Explorar portafolios</ActionLink>
                <ActionLink to={`${path}/vacantes`}>Gestionar vacantes</ActionLink>
              </div>
            )}
          </section>
          {team && (
            <section className="employer-panel">
              <h2>Equipo</h2>
              <ul className="employer-list">
                {team.members.map((member) => (
                  <li key={member.userId} className="employer-between">
                    <div><strong>{member.name}</strong><div className="employer-meta">{member.role === "owner" ? "Propietario" : "Reclutador"} · {member.email}</div></div>
                    {member.role === "recruiter" && organization.status !== "suspended" && (
                      <Form method="post" action={path} aria-label={`Retirar a ${member.name}`}>
                        <input type="hidden" name="userId" value={member.userId} />
                        <SubmitButton variant="quiet" name="intent" value="remove">Retirar</SubmitButton>
                      </Form>
                    )}
                  </li>
                ))}
              </ul>
              {team.invitations.length > 0 && <>
                <h3>Invitaciones pendientes</h3>
                <ul className="employer-list">
                  {team.invitations.map((invitation) => (
                    <li key={invitation.id}>{invitation.email} <span className="employer-meta">· Vence el {invitation.expiresAt.slice(0, 10)}</span></li>
                  ))}
                </ul>
              </>}
              {organization.status !== "suspended" && (
                <Form method="post" action={path} aria-label="Invitar reclutador" className="employer-form">
                  <TextField label="Correo del reclutador" name="email" type="email" required maxLength={254} />
                  <SubmitButton name="intent" value="invite">Invitar reclutador</SubmitButton>
                </Form>
              )}
            </section>
          )}
        </div>
      </div>
    </EmployerSection>
  );
}
