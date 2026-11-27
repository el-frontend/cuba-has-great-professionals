import { PageTrail } from "../../components/editorial/navigation";
import { Link } from "react-router";
import { listPublicPortfolios } from "../../../workers/modules/profiles/public-portfolios";
import { ButtonLink } from "../../components/ui/button";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/list";
import { PortfolioGrid } from "./ui";
import "./public.css";

export function headers() {
  return { "Cache-Control": "no-store" };
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const cursor = new URL(request.url).searchParams.get("antes");
  return { ...await listPublicPortfolios(env, 24, cursor), paginated: Boolean(cursor) };
}

export default function PortfolioList({ loaderData }: Route.ComponentProps) {
  const { items, nextCursor, paginated } = loaderData;
  return (
    <div className="talent-public">
      <title>Portafolios | ElFrontend Talento</title>
      <meta name="description" content="Explora portafolios públicos de profesionales cubanos." />
      <section className="public-shell public-section">
        <PageTrail title="Portafolios" />
        <header className="public-page-header">
          <div>
            <h1>Portafolios</h1>
            <p>Conoce a profesionales cubanos a través de sus proyectos y habilidades.</p>
          </div>
          <ButtonLink variant="primary" to="/perfil/portafolio">Publicar mi portafolio</ButtonLink>
        </header>
        {paginated && !items.length
          ? <p>Ya viste todos los portafolios disponibles.</p>
          : <PortfolioGrid portfolios={items} />}
        {(paginated || nextCursor) && (
          <nav className="public-pagination public-actions" aria-label="Páginas de portafolios">
            {paginated && <Link className="public-text-link" to="/portafolios">Volver al inicio de la galería</Link>}
            {nextCursor && <ButtonLink to={`?antes=${encodeURIComponent(nextCursor)}`}>Ver más portafolios</ButtonLink>}
          </nav>
        )}
      </section>
    </div>
  );
}
