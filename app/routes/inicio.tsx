import { Link } from "react-router";
import { ButtonLink } from "../components/ui/button";
import { listPublicPortfolios, readPublicActivity } from "../../workers/modules/profiles/public-portfolios";
import heroPhoto from "../assets/talento-estudio.webp";
import heroPhotoSmall from "../assets/talento-estudio-sm.webp";
import { PageSeo } from "../seo";
import { cloudflareContext } from "../worker-context.server";
import type { Route } from "./+types/inicio";
import { PortfolioGrid } from "./portfolios/ui";
import "./portfolios/public.css";
import "./inicio.css";

export const handle = { indexable: true };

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
      <PageSeo path="/" title="Trabajo remoto desde Cuba | Talento Cubano"
        description="Encuentra empresas que contratan cubanos, consulta referencias de empleo remoto desde Cuba y muestra tus proyectos con un portafolio profesional." />
      <section className="landing-hero" aria-labelledby="portada-titulo">
        <img
          className="landing-hero-photo"
          src={heroPhoto}
          srcSet={`${heroPhotoSmall} 620w, ${heroPhoto} 1080w`}
          sizes="(min-width: 49rem) 77vw, 100vw"
          alt=""
          width={1080}
          height={810}
          fetchPriority="high"
        />
        <div className="shell landing-hero-copy">
          <h1 id="portada-titulo">Desde Cuba, creando.</h1>
          <p>Descubre qué están construyendo profesionales cubanos en diseño y tecnología.</p>
          <div className="public-actions">
            <ButtonLink variant="primary" to="/portafolios">
              Explorar portafolios <span aria-hidden="true">→</span>
            </ButtonLink>
            <ButtonLink to="/perfil/portafolio">Publicar mi portafolio</ButtonLink>
          </div>
        </div>
      </section>

      <section className="shell landing-activity" aria-label="Actividad de Talento Cubano">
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
          <h2 id="directorio-titulo">Empresas que contratan cubanos</h2>
          <p>Consulta referencias de trabajo remoto desde Cuba y de empresas que patrocinan visas.</p>
        </div>
        <div className="public-actions">
          <ButtonLink variant="primary" to="/empresas">Consultar el directorio</ButtonLink>
          <Link className="public-text-link" to="/aportar">Aportar una referencia</Link>
        </div>
      </section>

      <section className="shell public-section landing-job-guide" aria-labelledby="guia-empleo-titulo">
        <header className="landing-section-header">
          <h2 id="guia-empleo-titulo">Cómo encontrar empleo desde Cuba</h2>
        </header>
        <ol>
          <li><strong>Busca empresas que puedan contratarte.</strong> En el directorio, filtra por «Remoto desde Cuba» si quieres trabajar desde la isla o por «Patrocinio de visa» si te interesa mudarte.</li>
          <li><strong>Comprueba si hay una vacante.</strong> Revisa la fecha y la fuente de la referencia en la ficha. Busca puestos abiertos en la página de empleo de la empresa y confirma si acepta candidaturas desde Cuba.</li>
          <li><strong>Prepara tu candidatura.</strong> Adapta tu CV al puesto y muestra qué hiciste en proyectos similares. Puedes <Link to="/perfil/portafolio">preparar tu portafolio en Talento Cubano</Link> y compartir el enlace cuando se publique.</li>
        </ol>
      </section>
    </div>
  );
}
