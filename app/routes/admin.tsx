import { data, redirect } from "react-router";
import { isOperator, readActor } from "../../workers/auth/actor";
import { ButtonLink, Card, Icon } from "../components/ui";
import { EditorialMetric, EditorialResult } from "../components/editorial/cards";
import { PageTrail, Workspace } from "../components/editorial/navigation";
import { cloudflareContext } from "../worker-context.server";
import type { Route } from "./+types/admin";

const privateHeaders = { "Cache-Control": "private, no-store" };
const dateFormat = new Intl.DateTimeFormat("es", { day: "numeric", month: "long", timeZone: "UTC" });

export async function loader({ context, request }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const actor = await readActor(env, request.headers);
  if (!actor) throw redirect("/cuenta", { headers: privateHeaders });
  if (!(await isOperator(env, actor))) {
    throw data({ message: "Esta sección requiere permiso de operador." }, { status: 403, headers: privateHeaders });
  }

  const [overview, pending] = await env.DB.batch([
    env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM portfolio_review WHERE status='pending') AS portfolios,
      (SELECT COUNT(*) FROM directory_contribution WHERE status='pending') AS referencesPending,
      (SELECT COUNT(*) FROM organization WHERE status='pending') AS companies,
      (SELECT COUNT(*) FROM evaluation_case WHERE case_status='open') AS evaluations,
      (SELECT COUNT(*) FROM contact_report WHERE status='pending') AS reports,
      (SELECT name FROM "user" WHERE id=?) AS name`).bind(actor.userId),
    env.DB.prepare(`WITH
      portfolios AS (
        SELECT id, json_extract(snapshot_json,'$.displayName') AS name, submitted_at AS at
        FROM portfolio_review WHERE status='pending' ORDER BY submitted_at, id LIMIT 1
      ), refs AS (
        SELECT id, company_name AS name, created_at AS at
        FROM directory_contribution WHERE status='pending' ORDER BY created_at, id LIMIT 1
      ), companies AS (
        SELECT id, name, created_at AS at FROM organization WHERE status='pending' ORDER BY created_at, id LIMIT 1
      )
      SELECT 'portfolio' AS kind,id,name,at FROM portfolios
      UNION ALL SELECT 'reference',id,name,at FROM refs
      UNION ALL SELECT 'company',id,name,at FROM companies
      ORDER BY at,id`),
  ]);
  const counts = overview.results[0] as {
    portfolios: number; referencesPending: number; companies: number; evaluations: number; reports: number; name: string;
  };
  const priority = pending.results as { kind: "portfolio" | "reference" | "company"; id: string; name: string; at: string }[];
  return data({ counts, priority }, { headers: privateHeaders });
}

export const headers = () => privateHeaders;
export { EmployerErrorPage as ErrorBoundary } from "./employer/ui";

const metricDefinitions = [
  { to: "/admin/portafolios", value: "portfolios", label: "Portafolios", description: "Pendientes de revisión", icon: "brief" },
  { to: "/admin/directorio", value: "referencesPending", label: "Referencias", description: "Aportes pendientes", icon: "file" },
  { to: "/admin/empresas", value: "companies", label: "Empresas", description: "Por verificar", icon: "building" },
  { to: "/operaciones/evaluaciones", value: "evaluations", label: "Evaluaciones", description: "En curso", icon: "calendar" },
] as const;

const priorityLinks = {
  portfolio: { description: "Solicitud de portafolio", to: (id: string) => `/admin/portafolios/${encodeURIComponent(id)}` },
  reference: { description: "Referencia al directorio", to: (id: string) => `/admin/directorio?aporte=${encodeURIComponent(id)}#revisar-aporte` },
  company: { description: "Solicitud de verificación", to: (id: string) => `/admin/empresas?empresa=${encodeURIComponent(id)}` },
};

export default function Administration({ loaderData: { counts, priority } }: Route.ComponentProps) {
  return <Workspace area="admin">
    <section aria-labelledby="admin-title">
      <title>Administración | ElFrontend Talento</title>
      <PageTrail title="Administración" />
      <header className="editorial-heading editorial-hero">
        <div>
          {counts.name && <p className="editorial-greeting">Hola, {counts.name.split(" ")[0]}</p>}
          <h1 id="admin-title">Administración</h1>
          <p>Revisa solicitudes, verifica empresas y da seguimiento a las evaluaciones.</p>
        </div>
        <ButtonLink variant="primary" to="/admin/portafolios">Revisar portafolios <Icon name="arrow" /></ButtonLink>
      </header>
      <div className="editorial-metrics" aria-label="Resumen de las colas">{metricDefinitions.map(({ value, ...metric }) =>
        <EditorialMetric key={value} {...metric} count={counts[value]} />)}
      </div>
      <div className="editorial-columns">
        <Card as="section" className="editorial-panel" aria-labelledby="admin-pending">
          <h2 id="admin-pending">Pendientes prioritarios</h2>
          {priority.length ? <ul className="editorial-results">{priority.map(({ kind, id, name, at }) =>
            <EditorialResult key={`${kind}/${id}`} label={name} to={priorityLinks[kind].to(id)}
              description={`${priorityLinks[kind].description} · ${dateFormat.format(new Date(at))}`} status="Pendiente" tone="muted" />)}
          </ul> : <p>Las colas de portafolios, referencias y empresas están al día.</p>}
        </Card>
        <Card as="section" className="editorial-panel" aria-labelledby="admin-tools">
          <h2 id="admin-tools">Otras tareas</h2>
          <ul className="editorial-results">
            <EditorialResult to="/admin/perfiles" icon="user" label="Revisión de perfiles" description="Evidencias y privacidad" />
            <EditorialResult to="/admin/contactos" icon="chat" label="Reportes de contacto" description={counts.reports ? `${counts.reports} por revisar` : "Conversaciones reportadas"} />
          </ul>
        </Card>
      </div>
    </section>
  </Workspace>;
}
