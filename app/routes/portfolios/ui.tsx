import { Link } from "react-router";
import { Card } from "../../components/ui/card";
import { Icon } from "../../components/ui/core";
import { portfolioPath } from "../../seo";
import type { PublicPortfolioCard } from "../../../workers/modules/profiles/public-portfolios";

export function PortfolioSkills({ skills }: { skills: string[] }) {
  return (
    <ul className="public-skills" aria-label="Habilidades">
      {[...new Set(skills)].map((skill) => <li key={skill}>{skill}</li>)}
    </ul>
  );
}

export function PortfolioGrid({ portfolios, headingLevel = 3 }: { portfolios: PublicPortfolioCard[]; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  if (!portfolios.length) {
    return (
      <div className="public-empty">
        <div>
          <Heading>Todavía no hay portafolios publicados</Heading>
          <p>Crea tu perfil y publica los proyectos que quieras compartir.</p>
        </div>
        <Link className="public-text-link" to="/perfil">Crear mi perfil</Link>
      </div>
    );
  }
  return (
    <ul className="public-portfolio-grid">
      {portfolios.map((profile) => {
        const initials = profile.displayName.trim().split(/\s+/u).slice(0, 2)
          .map((part) => Array.from(part)[0]).join("").toLocaleUpperCase("es");
        const titleId = `portfolio-${profile.id}`;
        return (
          <Card as="li" className="public-portfolio-card" key={profile.id}>
            <Link to={portfolioPath(profile.id)} aria-labelledby={titleId}>
              <header className="public-card-identity">
                <span className="public-initials" aria-hidden="true">{initials}</span>
                <div>
                  <Heading id={titleId}>{profile.displayName}</Heading>
                  <p>{profile.primaryRole}</p>
                  {profile.projectName && <p className="public-card-project">{profile.projectName}</p>}
                </div>
                <Icon name="arrow" />
              </header>
              {profile.skills.length > 0 && <PortfolioSkills skills={profile.skills} />}
            </Link>
          </Card>
        );
      })}
    </ul>
  );
}
