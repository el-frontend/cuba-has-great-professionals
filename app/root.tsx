import { useEffect, useRef, type ReactNode } from "react";
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  NavLink,
  Outlet,
  Scripts,
  ScrollRestoration,
  useMatches,
} from "react-router";
import type { Route } from "./+types/root";
import { profileLogoutEvent, removeProfileDraft } from "./profile-draft-storage";
import { Glyph, PageTrail } from "./components/editorial/navigation";
import { Button, ButtonLink } from "./components/ui/button";
import { cloudflareContext } from "./worker-context.server";
import "./styles.css";
import "./components/ui/theme.css";
import "./public-redesign.css";

const redesignedRoutes = new Set(["routes/inicio", "routes/portfolios/list", "routes/directory/list"]);

export function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  return { origin: new URL(env.APP_ORIGIN).origin };
}

export function Layout({ children }: { children: ReactNode }) {
  const publicRedesign = redesignedRoutes.has(useMatches().at(-1)?.id ?? "");
  const navigation = useRef<HTMLElement>(null);
  const closeMenu = () => navigation.current?.hidePopover?.();

  useEffect(() => {
    if (!publicRedesign) return;
    const desktop = window.matchMedia("(min-width: 42rem)");
    desktop.addEventListener("change", closeMenu);
    return () => desktop.removeEventListener("change", closeMenu);
  }, [publicRedesign]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== profileLogoutEvent || !event.newValue) return;
      const scope = event.newValue.split(".", 1)[0];
      if (!/^[a-f0-9]{64}$/.test(scope)) return;
      removeProfileDraft(scope);
      if (/^\/perfil(?:\/|$)/.test(location.pathname)) {
        location.replace("/cuenta");
      }
    }
    addEventListener("storage", onStorage);
    return () => removeEventListener("storage", onStorage);
  }, []);

  return (
    <html lang="es">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#235442" />
        <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" type="image/x-icon" />
        <link rel="icon" href="/favicon.svg" sizes="any" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <Meta />
        <Links />
      </head>
      <body data-public-redesign={publicRedesign || undefined}>
        <a className="skip-link" href="#contenido">
          Ir al contenido
        </a>
        <header className="site-header">
          <div className="shell header-inner">
            <Link className="site-name" to="/" aria-label="Talento Cubano, inicio">
              <img className="site-mark" src="/favicon.svg" width={34} height={34} alt="" />
              <span>Talento <strong>Cubano</strong></span>
            </Link>
            {publicRedesign ? <div className="public-header-actions">
              <nav className="public-menu" id="public-menu" popover="auto" ref={navigation} aria-label="Navegación principal">
                <ul>
                  <li><NavLink to="/portafolios" onClick={closeMenu}>Portafolios</NavLink></li>
                  <li><NavLink to="/empresas" onClick={closeMenu}>Empresas</NavLink></li>
                  <li><NavLink to="/aportar" onClick={closeMenu}>Aportar</NavLink></li>
                </ul>
              </nav>
              <ButtonLink className="site-account" to="/cuenta">Mi cuenta</ButtonLink>
              <Button className="public-menu-toggle" variant="icon" aria-label="Menú principal"
                aria-controls="public-menu" popoverTarget="public-menu">
                <Glyph name="menu" />
              </Button>
            </div> : <nav aria-label="Navegación principal">
              <NavLink to="/portafolios">Portafolios</NavLink>
              <NavLink to="/empresas">Empresas</NavLink>
              <NavLink to="/aportar">Aportar</NavLink>
              <ButtonLink className="site-account" to="/cuenta">Mi cuenta</ButtonLink>
            </nav>}
          </div>
        </header>
        <main id="contenido" tabIndex={-1}>
          {children}
        </main>
        <footer className="shell site-footer">
          <p>Talento Cubano</p>
          <p>Hecho con amor <span className="site-footer-heart" aria-hidden="true">♥</span> para la comunidad cubana</p>
        </footer>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const heading = status === 404 ? "No encontramos esta página"
    : status === 403 ? "Acceso restringido" : "No pudimos cargar esta página";

  return (
    <section className="shell error-page">
      <title>{`${heading} | Talento Cubano`}</title>
      <PageTrail title={heading} />
      <h1>{heading}</h1>
      <p>{status === 404 ? "Revisa la dirección o vuelve al inicio."
        : status === 403 ? "Tu cuenta necesita permiso para abrir esta sección." : "Vuelve a intentarlo en unos minutos."}</p>
      {status === 403 && <ButtonLink variant="primary" to="/cuenta">Ir a Mi cuenta</ButtonLink>}
    </section>
  );
}
