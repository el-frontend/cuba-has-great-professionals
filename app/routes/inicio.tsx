import { Link } from "react-router";
import { Glyph } from "../components/editorial/navigation";
import { ButtonLink } from "../components/ui/button";
import { Icon } from "../components/ui/core";
import { countPublicPortfolios, listPublicPortfolios } from "../../workers/modules/profiles/public-portfolios";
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
  const [portfolioCount, recent] = await Promise.all([countPublicPortfolios(env), listPublicPortfolios(env, 4)]);
  return { portfolioCount, latest: recent.items };
}

const formatCount = new Intl.NumberFormat("es");

export default function Inicio({ loaderData }: Route.ComponentProps) {
  const { portfolioCount, latest } = loaderData;
  const portfolioTitle = portfolioCount === 0 ? "Portafolios profesionales"
    : portfolioCount === 1 ? "1 portafolio activo" : `${formatCount.format(portfolioCount)} portafolios activos`;
  return (
    <div className="talent-public">
      <PageSeo path="/" title="Trabajo remoto desde Cuba | Talento Cubano"
        description="Encuentra empresas que contratan cubanos, consulta referencias de empleo remoto desde Cuba y muestra tus proyectos con un portafolio profesional." />
      <section className="landing-hero" aria-labelledby="portada-titulo">
        <img
          className="landing-hero-photo"
          src={heroPhoto}
          srcSet={`${heroPhotoSmall} 620w, ${heroPhoto} 1080w`}
          sizes="100vw"
          alt=""
          width={1080}
          height={810}
          fetchPriority="high"
        />
        <div className="shell landing-hero-copy">
          <h1 id="portada-titulo">Desde Cuba, creando.</h1>
          <p>Descubre qué están construyendo profesionales cubanos en diseño y tecnología, y explora empresas con oportunidades remotas o de reubicación.</p>
          <div className="public-actions">
            <ButtonLink variant="primary" to="/portafolios">
              Explorar portafolios <Icon name="arrow" />
            </ButtonLink>
            <ButtonLink to="/perfil/portafolio">Publicar mi portafolio</ButtonLink>
          </div>
        </div>
      </section>

      <section className="shell landing-activity" aria-label="Actividad de Talento Cubano">
        <ul className="landing-pillars">
          <li>
            <Glyph name="user" />
            <div><strong>{portfolioTitle}</strong><p>Proyectos de profesionales cubanos</p></div>
          </li>
          <li>
            <Glyph name="brief" />
            <div><strong>Remoto y patrocinio de visa</strong><p>Referencias de contratación</p></div>
          </li>
          <li>
            <Glyph name="chat" />
            <div><strong>Comunidad abierta</strong><p>Aporta referencias o suma tu perfil</p></div>
          </li>
        </ul>
      </section>

      <section className="shell public-section landing-recent" aria-labelledby="recientes-titulo">
        <header className="landing-section-header">
          <h2 id="recientes-titulo">Portafolios recientes</h2>
          <Link className="public-text-link" to="/portafolios">
            Ver todos los portafolios <Icon name="arrow" />
          </Link>
        </header>
        <PortfolioGrid portfolios={latest} />
      </section>

      <section className="shell public-section" aria-labelledby="directorio-titulo">
        <div className="landing-directory">
          <div>
            <h2 id="directorio-titulo">Empresas que contratan cubanos</h2>
            <p>Consulta referencias de trabajo remoto desde Cuba y de empresas que patrocinan visas.</p>
          </div>
          <div className="public-actions">
            <ButtonLink variant="primary" to="/empresas">Consultar el directorio</ButtonLink>
            <ButtonLink to="/aportar">Aportar una referencia</ButtonLink>
          </div>
        </div>
      </section>

      <section className="shell public-section landing-job-guide" aria-labelledby="guia-empleo-titulo">
        <header className="landing-section-header">
          <h2 id="guia-empleo-titulo">Cómo encontrar empleo desde Cuba</h2>
        </header>
        <ol role="list">
          <li>
            <span>Paso 1 · Filtrar</span>
            <h3>Busca empresas que puedan contratarte</h3>
            <p>En el directorio, filtra por «Remoto desde Cuba» si quieres trabajar desde la isla o por «Patrocinio de visa» si te interesa mudarte.</p>
          </li>
          <li>
            <span>Paso 2 · Verificar</span>
            <h3>Comprueba si hay una vacante</h3>
            <p>Revisa la fecha y la fuente de la referencia en la ficha. Busca puestos abiertos en la página de empleo de la empresa y confirma si acepta candidaturas desde Cuba.</p>
          </li>
          <li>
            <span>Paso 3 · Aplicar</span>
            <h3>Prepara tu candidatura</h3>
            <p>Adapta tu CV al puesto y muestra qué hiciste en proyectos similares. Puedes <Link to="/perfil/portafolio">preparar tu portafolio en Talento Cubano</Link> y compartir el enlace cuando se publique.</p>
          </li>
        </ol>
      </section>
    </div>
  );
}
