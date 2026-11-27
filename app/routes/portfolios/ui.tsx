import { Link } from "react-router";
import { Card } from "../../components/ui/card";
import type { PublicPortfolioCard } from "../../../workers/modules/profiles/public-portfolios";

export function PortfolioSkills({ skills }: { skills: string[] }) {
  return (
    <ul className="public-skills" aria-label="Habilidades">
      {[...new Set(skills)].map((skill) => <li key={skill}>{skill}</li>)}
    </ul>
  );
}

export function PortfolioGrid({ portfolios }: { portfolios: PublicPortfolioCard[] }) {
  if (!portfolios.length) {
    return (
      <div className="public-empty">
        <div>
          <h3>Todavía no hay portafolios publicados</h3>
          <p>Crea tu perfil y publica los proyectos que quieras compartir.</p>
        </div>
        <Link className="public-text-link" to="/perfil">Crear mi perfil</Link>
      </div>
    );
  }
  return (
    <ul className="public-portfolio-grid">
      {portfolios.map((profile) => {
        const initials = profile.displayName.split(/\s+/u).slice(0, 2)
          .map((part) => Array.from(part)[0]).join("").toLocaleUpperCase("es");
        return (
          <Card as="li" className="public-portfolio-card" key={profile.id}>
            <header className="public-card-identity">
              <span className="public-initials" aria-hidden="true">{initials}</span>
              <div>
                <h3><Link to={`/portafolios/${profile.id}`}>{profile.displayName}</Link></h3>
                <p>{profile.primaryRole}</p>
              </div>
            </header>
            {profile.projectName && <p className="public-card-project">{profile.projectName}</p>}
            <PortfolioSkills skills={profile.skills} />
          </Card>
        );
      })}
    </ul>
  );
}
