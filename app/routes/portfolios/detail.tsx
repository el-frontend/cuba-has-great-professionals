import { PageTrail } from "../../components/editorial/navigation";
import { data } from "react-router";
import { readPublicPortfolio } from "../../../workers/modules/profiles/public-portfolios";
import { Card } from "../../components/ui/card";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/detail";
import { PortfolioSkills } from "./ui";
import "./public.css";

const noCache = { "Cache-Control": "no-store" };
export function headers() { return noCache; }

export async function loader({ context, params }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const profile = await readPublicPortfolio(env, params.profileId);
  return data(profile, { status: profile ? 200 : 404, headers: noCache });
}

const linkNames = { linkedin: "LinkedIn", github: "GitHub", x: "X", website: "Sitio personal" };

export default function PortfolioDetail({ loaderData: profile }: Route.ComponentProps) {
  if (!profile) {
    return (
      <div className="talent-public">
        <title>Portafolio no disponible | ElFrontend Talento</title>
        <section className="public-shell public-section">
          <PageTrail title="Portafolio no disponible" />
          <header className="public-page-header">
            <h1>Portafolio no disponible</h1>
          </header>
        </section>
      </div>
    );
  }
  return (
    <div className="talent-public">
      <title>{`${profile.displayName} | Portafolios de ElFrontend Talento`}</title>
      <article className="public-shell public-section public-profile">
        <PageTrail title={profile.displayName} />
        <header className="public-profile-header">
          <h1>{profile.displayName}</h1>
          <p>{profile.primaryRole}</p>
          <PortfolioSkills skills={profile.skills} />
        </header>
        <div className="public-profile-content" data-with-links={profile.links.length > 0 && profile.projects.length > 0}>
          {profile.projects.length > 0 && (
            <section className="public-profile-projects" aria-labelledby="proyectos-titulo">
              <h2 id="proyectos-titulo">Proyectos</h2>
              <ul>
                {profile.projects.map((project) => (
                  <Card as="li" key={project.id}>
                    <h3><a href={project.url} rel="ugc noreferrer">{project.name}</a></h3>
                    {project.contribution && <p>{project.contribution}</p>}
                    {project.outcome && <p>{project.outcome}</p>}
                    {project.technologies.length > 0 && <PortfolioSkills skills={project.technologies} />}
                  </Card>
                ))}
              </ul>
            </section>
          )}
          {profile.links.length > 0 && (
            <Card className="public-profile-links" aria-labelledby="enlaces-titulo">
              <h2 id="enlaces-titulo">Enlaces profesionales</h2>
              <ul className="public-actions">
                {profile.links.map((link) => (
                  <li key={link.kind}><a className="public-text-link" href={link.url} rel="ugc noreferrer">{linkNames[link.kind]}</a></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </article>
    </div>
  );
}
