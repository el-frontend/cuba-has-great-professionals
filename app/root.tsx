import { useEffect, type ReactNode } from "react";
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  NavLink,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";
import type { Route } from "./+types/root";
import { profileLogoutEvent, removeProfileDraft } from "./profile-draft-storage";
import { PageTrail } from "./components/editorial/navigation";
import { ButtonLink } from "./components/ui/button";
import "./styles.css";
import "./components/ui/theme.css";

export function Layout({ children }: { children: ReactNode }) {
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
        <Meta />
        <Links />
      </head>
      <body>
        <a className="skip-link" href="#contenido">
          Ir al contenido
        </a>
        <header className="site-header">
          <div className="shell header-inner">
            <Link className="site-name" to="/" aria-label="ElFrontend Talento, inicio">
              <span className="site-mark" aria-hidden="true">E<span>·</span></span>
              <span>ElFrontend <strong>Talento</strong></span>
            </Link>
            <nav aria-label="Navegación principal">
              <NavLink to="/portafolios">Portafolios</NavLink>
              <NavLink to="/empresas">Empresas</NavLink>
              <Link to="/aportar">Aportar</Link>
              <ButtonLink className="site-account" to="/cuenta">Mi cuenta</ButtonLink>
            </nav>
          </div>
        </header>
        <main id="contenido" tabIndex={-1}>
          {children}
        </main>
        <footer className="shell site-footer">
          <p>Una iniciativa de ElFrontend.</p>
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
      <title>{`${heading} | ElFrontend Talento`}</title>
      <PageTrail title={heading} />
      <h1>{heading}</h1>
      <p>{status === 404 ? "Revisa la dirección o vuelve al inicio."
        : status === 403 ? "Tu cuenta necesita permiso para abrir esta sección." : "Vuelve a intentarlo en unos minutos."}</p>
      {status === 403 && <ButtonLink variant="primary" to="/cuenta">Ir a Mi cuenta</ButtonLink>}
    </section>
  );
}
