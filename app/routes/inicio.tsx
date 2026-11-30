import { Link } from "react-router";
import { ButtonLink } from "../components/ui/button";
import { listPublicPortfolios, readPublicActivity } from "../../workers/modules/profiles/public-portfolios";
import heroPhoto from "../assets/talento-estudio.webp";
import heroPhotoSmall from "../assets/talento-estudio-sm.webp";
import { cloudflareContext } from "../worker-context.server";
import type { Route } from "./+types/inicio";
import { PortfolioGrid } from "./portfolios/ui";
import "./portfolios/public.css";
import "./inicio.css";

export function headers() {
  return { "Cache-Control": "no-store" };
}

export async function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const [activity, recent] = await Promise.all([readPublicActivity(env), listPublicPortfolios(env, 6)]);
  return { activity, latest: recent.items };
}

const formatCount = new Intl.NumberFormat("es");

export default function Inicio({ loaderData }: Route.ComponentProps) {
  const { activity, latest } = loaderData;
  const metrics = {
    "Perfiles públicos": activity.profiles,
    "Empresas verificadas": activity.companies,
    "Entrevistas realizadas": activity.interviews,
    "Contrataciones registradas": activity.hires,
  };
  return (
    <div className="talent-public">
      <title>ElFrontend Talento</title>
      <meta name="description" content="Explora portafolios de profesionales cubanos y encuentra empresas que contratan desde Cuba o patrocinan visas." />
      <section className="landing-hero" aria-labelledby="portada-titulo">
        <div className="shell landing-hero-layout">
          <div className="landing-hero-copy">
            <h1 id="portada-titulo">Talento cubano en acción.</h1>
            <p>Descubre proyectos de profesionales cubanos y conoce a las personas que los hicieron posibles.</p>
            <div className="public-actions">
              <ButtonLink variant="primary" to="/portafolios">
                Explorar portafolios <span aria-hidden="true">→</span>
              </ButtonLink>
              <ButtonLink to="/perfil/portafolio">Publicar mi portafolio</ButtonLink>
            </div>
          </div>
          <img
            className="landing-hero-photo"
            src={heroPhoto}
            srcSet={`${heroPhotoSmall} 620w, ${heroPhoto} 1080w`}
            sizes="(width < 48rem) calc(100vw - 2 * clamp(1rem, 3.45vw, 3.65rem)), (width < 96rem) 42vw, 40rem"
            alt=""
            width={1080}
            height={810}
            fetchPriority="high"
          />
        </div>
      </section>

      <section className="shell landing-activity" aria-label="Actividad de ElFrontend Talento">
        <dl className="landing-metrics">
          {Object.entries(metrics).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{formatCount.format(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="shell public-section landing-recent" aria-labelledby="recientes-titulo">
        <header className="landing-section-header">
          <h2 id="recientes-titulo">Portafolios recientes</h2>
          <Link className="public-text-link" to="/portafolios">
            Ver todos los portafolios <span aria-hidden="true">→</span>
          </Link>
        </header>
        <PortfolioGrid portfolios={latest} />
      </section>

      <section className="shell landing-directory" aria-labelledby="directorio-titulo">
        <div>
          <h2 id="directorio-titulo">Empresas que contratan desde Cuba</h2>
          <p>Consulta oportunidades de trabajo remoto y referencias de patrocinio de visa.</p>
        </div>
        <div className="public-actions">
          <ButtonLink variant="primary" to="/empresas">Consultar el directorio</ButtonLink>
          <Link className="public-text-link" to="/aportar">Aportar una referencia</Link>
        </div>
      </section>
    </div>
  );
}
