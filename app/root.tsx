import { useEffect, type ReactNode } from "react";
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";
import type { Route } from "./+types/root";
import { profileLogoutEvent, removeProfileDraft } from "./profile-draft-storage";
import "./styles.css";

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
        <meta name="theme-color" content="#173f35" />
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
              ElFrontend <strong>Talento</strong>
            </Link>
            <nav aria-label="Navegación principal">
              <Link to="/empresas">Empresas</Link>
              <Link to="/aportar">Aportar</Link>
              <Link to="/cuenta">Mi cuenta</Link>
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
  const missing = isRouteErrorResponse(error) && error.status === 404;

  return (
    <section className="shell error-page">
      <title>{missing ? "Página no encontrada | ElFrontend Talento" : "ElFrontend Talento"}</title>
      <h1>{missing ? "No encontramos esta página" : "No pudimos cargar esta página"}</h1>
      <p>{missing ? "Revisa la dirección o vuelve al inicio." : "Vuelve a intentarlo en unos minutos."}</p>
      <Link to="/">Volver al inicio</Link>
    </section>
  );
}
