import { PageTrail } from "../../components/editorial/navigation";
import { Link } from "react-router";
import { listPublicPortfolios } from "../../../workers/modules/profiles/public-portfolios";
import { ButtonLink } from "../../components/ui/button";
import { PageSeo } from "../../seo";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/list";
import { PortfolioGrid } from "./ui";
import "./public.css";

export const handle = { indexable: true };
const portfolioFilters = ["Full Stack", "Backend", "Next.js", "TypeScript"];

export function headers() {
  return { "Cache-Control": "no-store" };
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const params = new URL(request.url).searchParams;
  const cursor = params.get("antes");
  const skill = portfolioFilters.find((filter) => filter === params.get("habilidad"));
  const { validCursor, ...result } = await listPublicPortfolios(env, 24, cursor, skill);
  return { ...result, paginated: Boolean(cursor), cursor: validCursor ? cursor : null, skill };
}

function galleryPath(skill?: string, cursor?: string | null) {
  const params = new URLSearchParams();
  if (skill) params.set("habilidad", skill);
  if (cursor) params.set("antes", cursor);
  return params.size ? `/portafolios?${params}` : "/portafolios";
}

export default function PortfolioList({ loaderData }: Route.ComponentProps) {
  const { items, nextCursor, paginated, cursor, skill } = loaderData;
  return (
    <div className="talent-public">
      <PageSeo path={galleryPath(skill, cursor)} title="Portafolios de profesionales cubanos | Talento Cubano"
        description="Explora portafolios de profesionales cubanos en diseño y tecnología. Conoce sus proyectos, habilidades y contribuciones."
        noindex={Boolean(skill)} />
      <section className="shell public-list-page">
        <PageTrail title="Portafolios" compact />
        <header className="public-page-header">
          <div>
            <h1>Portafolios</h1>
            <p>Conoce a profesionales cubanos en diseño y tecnología a través de sus proyectos, experiencia y habilidades.</p>
          </div>
          <ButtonLink variant="primary" to="/perfil/portafolio">Publicar mi portafolio</ButtonLink>
        </header>
        <div className="portfolio-filter-bar">
          <nav aria-label="Filtrar portafolios">
            <Link to={galleryPath()} aria-current={!skill ? "true" : undefined}>Todos</Link>
            {portfolioFilters.map((filter) => (
              <Link key={filter} to={galleryPath(filter)} aria-current={skill === filter ? "true" : undefined}>{filter}</Link>
            ))}
          </nav>
          {items.length > 0 && <span>{items.length === 1 ? "1 perfil público" : `${items.length} perfiles públicos`}{(paginated || nextCursor) && " en esta página"}</span>}
        </div>
        {items.length === 0 && (skill || paginated)
          ? <div className="public-empty">
            <h2>{paginated ? "Ya viste todos los portafolios disponibles" : "Sin coincidencias"}</h2>
            {!paginated && <Link className="public-text-link" to={galleryPath()}>Ver todos los portafolios</Link>}
          </div>
          : <PortfolioGrid portfolios={items} headingLevel={2} />}
        {(paginated || nextCursor) && (
          <nav className="public-pagination public-actions" aria-label="Páginas de portafolios">
            {paginated && <Link className="public-text-link" to={galleryPath(skill)}>Volver al inicio de la galería</Link>}
            {nextCursor && <ButtonLink to={galleryPath(skill, nextCursor)} rel="next">Ver más portafolios</ButtonLink>}
          </nav>
        )}
      </section>
    </div>
  );
}
