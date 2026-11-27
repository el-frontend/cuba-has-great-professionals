import { Card } from "../../components/ui";
import type { PortfolioSnapshot } from "../../../workers/modules/profiles/portfolio-review";
import { links } from "./editor-fields";

export function PortfolioContent({ title, snapshot }: { title: string; snapshot: PortfolioSnapshot }) {
  return (
    <Card className="profile-card">
      <h2>{title}</h2>
      <p><strong>{snapshot.displayName || "Nombre pendiente"}</strong> · {snapshot.primaryRole || "Rol pendiente"}</p>
      <p>Habilidades: {snapshot.skills.join(", ") || "Sin indicar"}</p>
      {snapshot.projects.length > 0 && (
        <>
          <h3>Proyectos</h3>
          <ul>
            {snapshot.projects.map(project => <li key={project.id}>
              <a href={project.url} rel="ugc noreferrer">{project.name}</a>
              {project.contribution && <p>{project.contribution}</p>}
              {project.technologies.length > 0 && <p>{project.technologies.join(", ")}</p>}
              {project.outcome && <p>{project.outcome}</p>}
            </li>)}
          </ul>
        </>
      )}
      {snapshot.links.length > 0 && (
        <>
          <h3>Enlaces profesionales</h3>
          <ul>{snapshot.links.map(link => <li key={link.kind}><a href={link.url} rel="ugc noreferrer">{links[link.kind]}</a></li>)}</ul>
        </>
      )}
    </Card>
  );
}

export const portfolioStatusLabels = {
  pending: "En revisión",
  approved: "Aprobado",
  changes_requested: "Cambios solicitados",
  rejected: "Rechazado",
  withdrawn: "Retirado",
  superseded: "Sustituido por una edición",
};
