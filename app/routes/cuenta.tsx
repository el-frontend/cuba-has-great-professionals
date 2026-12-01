import { Form, Link, useNavigation } from "react-router";
import { useEffect, useRef, useState } from "react";
import { accountPath, maximumPasswordLength, minimumPasswordLength } from "../../workers/auth/policy.ts";
import { cloudflareContext } from "../worker-context.server";
import { clearProfileDraftOnLogout } from "../profile-draft-storage";
import { Button, ButtonLink, Card, Icon, Input } from "../components/ui";
import { EditorialResult, EditorialShortcut } from "../components/editorial/cards";
import { PageTrail, Workspace } from "../components/editorial/navigation";
import { portfolioStatusLabels } from "./profile/portfolio-content";
import type { Route } from "./+types/cuenta";
import { accountHeaders, loadAccount, submitAccount } from "./cuenta.server";
import "./cuenta.css";

const registerPath = `${accountPath}/registro`;
const forgotPasswordPath = `${accountPath}/recuperar`;

export function loader({ request, params, context }: Route.LoaderArgs) {
  return loadAccount(context.get(cloudflareContext).env, request, params.vista);
}

export function action({ request, context }: Route.ActionArgs) {
  const { env, ctx } = context.get(cloudflareContext);
  return submitAccount(env, ctx, request);
}

export function headers() {
  return accountHeaders;
}

const headings = {
  acceso: "Iniciar sesión",
  registro: "Crear cuenta",
  recuperar: "Recuperar acceso",
  restablecer: "Cambiar contraseña",
};

const formPaths = {
  acceso: accountPath,
  registro: registerPath,
  recuperar: forgotPasswordPath,
  // React Router conserva el token de la URL cuando Form no recibe action.
  restablecer: undefined,
};

const submitLabels = { ...headings, recuperar: "Enviar enlace", restablecer: "Guardar contraseña" };

function PasswordFields({ view, passwordError, confirmationError }: {
  view: "acceso" | "registro" | "restablecer";
  passwordError?: string;
  confirmationError?: string;
}) {
  const [visible, setVisible] = useState(false);
  const isNewPassword = view !== "acceso";
  const type = visible ? "text" : "password";

  return <>
    <div className="account-field">
      <label htmlFor="account-password">{view === "restablecer" ? "Nueva contraseña" : "Contraseña"}</label>
      <Input
        id="account-password" name="password" type={type}
        autoComplete={isNewPassword ? "new-password" : "current-password"}
        spellCheck={false} autoCapitalize="none" autoCorrect="off"
        minLength={isNewPassword ? minimumPasswordLength : undefined} maxLength={maximumPasswordLength}
        aria-invalid={passwordError ? true : undefined}
        aria-describedby={passwordError ? "account-password-error" : isNewPassword ? "account-password-length" : undefined}
        required
      />
      {passwordError && <p className="account-error" id="account-password-error" role="alert">{passwordError}</p>}
      {isNewPassword && !passwordError && (
        <p className="account-hint" id="account-password-length">Usa al menos {minimumPasswordLength} caracteres.</p>
      )}
    </div>
    {view === "registro" && <>
      <div className="account-field">
        <label htmlFor="account-password-confirmation">Confirmar contraseña</label>
        <Input
          id="account-password-confirmation" name="passwordConfirmation" type={type} autoComplete="new-password"
          spellCheck={false} autoCapitalize="none" autoCorrect="off"
          maxLength={maximumPasswordLength} aria-invalid={confirmationError ? true : undefined}
          aria-describedby={confirmationError ? "account-password-confirmation-error" : undefined} required
        />
        {confirmationError && (
          <p className="account-error" id="account-password-confirmation-error" role="alert">{confirmationError}</p>
        )}
      </div>
      <Button className="account-password-toggle" variant="secondary" type="button" aria-pressed={visible}
        aria-controls="account-password account-password-confirmation" onClick={() => setVisible(!visible)}>
        Mostrar contraseñas
      </Button>
    </>}
  </>;
}

export default function Cuenta({ loaderData, actionData }: Route.ComponentProps) {
  const { view, email, operator, overview, draftScope, notice, token, invitation, invalidRecovery } = loaderData;
  const invitationQuery = invitation ? `?invitacion=${invitation}` : "";
  const navigation = useNavigation();
  const loggingOut = useRef<string | null>(null);
  const heading = headings[view];

  useEffect(() => {
    if (navigation.state !== "idle" || !loggingOut.current) return;
    const scope = loggingOut.current;
    loggingOut.current = null;
    if (!email && !actionData?.message) clearProfileDraftOnLogout(scope);
  }, [actionData, email, navigation.state]);

  function fieldError(field: "name" | "email") {
    if (actionData?.field !== field) return null;
    return <p className="account-error" id={`account-${field}-error`} role="alert">{actionData.message}</p>;
  }

  function invalidField(field: "name" | "email") {
    return actionData?.field === field || undefined;
  }

  if (email && overview) {
    const { name, profileStatus, portfolioPublished, portfolioReview, organizations, conversation, evaluation } = overview;
    const portfolioStatus = portfolioReview === "pending" ? "En revisión"
      : portfolioPublished ? "Publicado" : portfolioReview ? portfolioStatusLabels[portfolioReview] : "Sin publicar";
    return <Workspace area="account" operator={operator}>
      <section aria-labelledby="account-heading">
        <title>Mi cuenta | ElFrontend Talento</title>
        <header className="editorial-heading">
          <div>
            <h1 id="account-heading">Mi cuenta</h1>
            <p>{name ? `Hola, ${name.trim().split(/\s+/)[0]}. ` : ""}Gestiona tu perfil, tu portafolio y tus conversaciones.</p>
          </div>
          <ButtonLink to="/perfil" variant="primary">{profileStatus ? "Editar mi perfil" : "Crear mi perfil"} <Icon name="arrow" /></ButtonLink>
        </header>
        {notice && <p className="account-notice" role="status">{notice}</p>}
        {actionData?.message && <p className="account-error" role="alert">{actionData.message}</p>}
        <div className="editorial-columns">
          <div className="editorial-stack">
            <section aria-labelledby="presence-heading">
              <h2 className="editorial-section-heading" id="presence-heading">Tu presencia en Talento</h2>
              <div className="editorial-shortcuts">
                <EditorialShortcut to="/perfil" icon="user" label="Perfil profesional"
                  description="Actualiza tu experiencia y tus habilidades." status={profileStatus ?? "Sin crear"} />
                <EditorialShortcut to="/perfil/portafolio" icon="brief" label="Portafolio público"
                  description="Revisa tus proyectos y el estado de publicación." status={portfolioStatus}
                  tone={portfolioStatus === "Publicado" ? "success" : "muted"} />
              </div>
            </section>
            <Card as="section" className="editorial-panel" aria-labelledby="activity-heading">
              <h2 id="activity-heading">Tu actividad</h2>
              <ul className="editorial-results">
                <EditorialResult icon="chat" label="Conversaciones" to={conversation ? `/perfil/contactos/${conversation.id}` : "/perfil/contactos"}
                  description={conversation?.company ?? "Aquí verás los mensajes de empresas verificadas."}
                  status={conversation?.status === "open" ? "Abierta" : conversation ? "Cerrada" : undefined} />
                <EditorialResult icon="calendar" label="Mis evaluaciones" to={evaluation ? `/evaluaciones/${evaluation.id}` : "/perfil/evaluaciones"}
                  description={evaluation ? `${evaluation.vacancy} · ${evaluation.company}` : "Consulta tus invitaciones y entrevistas."} />
              </ul>
            </Card>
            <Card as="section" className="editorial-panel" aria-labelledby="organizations-heading">
              <div className="account-panel-heading">
                <h2 id="organizations-heading">Mis organizaciones</h2>
                <ButtonLink to="/organizaciones">Gestionar organizaciones <Icon name="arrow" /></ButtonLink>
              </div>
              {organizations.length ? <ul className="editorial-results">{organizations.map((organization) =>
                <EditorialResult key={organization.id} label={organization.name} description="Área de empresa"
                  to={`/organizaciones/${organization.id}`} status={organization.status === "verified" ? "Verificada"
                    : organization.status === "pending" ? "Pendiente" : "Suspendida"} tone={organization.status === "verified" ? "success" : "muted"} />)}
              </ul> : <p>Registra una empresa para acceder a las herramientas de contratación.</p>}
            </Card>
          </div>
          <aside className="editorial-stack" aria-label="Sesión y preferencias">
            <Card as="section" className="editorial-panel" aria-labelledby="session-heading">
              <h2 id="session-heading">Tu sesión</h2>
              <dl className="editorial-summary">
                {name && <div><dt>Nombre</dt><dd>{name}</dd></div>}
                <div><dt>Correo verificado</dt><dd>{email}</dd></div>
              </dl>
              <Form method="post" action={accountPath} aria-label="Sesión"
                onSubmit={() => { loggingOut.current = draftScope; }}>
                <Button variant="secondary" type="submit" name="intent" value="salir" disabled={navigation.state === "submitting"}>Cerrar sesión</Button>
              </Form>
            </Card>
            <Card as="section" className="editorial-panel" aria-labelledby="preferences-heading">
              <h2 id="preferences-heading">Preferencias</h2>
              <ButtonLink to="/perfil/privacidad">Privacidad y visibilidad</ButtonLink>
            </Card>
            {operator && <EditorialShortcut to="/admin" icon="shield" label="Administración"
              description="Abre las colas de revisión y las evaluaciones de ElFrontend." />}
          </aside>
        </div>
      </section>
    </Workspace>;
  }

  return (
    <section className="shell account-page" aria-labelledby="account-heading">
      <title>{`${heading} | ElFrontend Talento`}</title>
      <PageTrail title={heading} />
      <h1 id="account-heading">{heading}</h1>
      <div className="account">
        {notice && (
          <p className="account-notice" role="status">
            {notice}{invalidRecovery && <> <Link to={forgotPasswordPath}>Solicitar otro enlace</Link></>}
          </p>
        )}
        {actionData?.message && !actionData.field && <p className="account-error" role="alert">{actionData.message}</p>}
        <Form className="account-form" key={view} method="post" action={formPaths[view] ? formPaths[view] + invitationQuery : undefined} aria-labelledby="account-heading">
          <input type="hidden" name="intent" value={view} />
          {invitation && <input type="hidden" name="invitation" value={invitation} />}
          {token && <input type="hidden" name="token" value={token} />}

          {view === "registro" && (
            <div className="account-field">
              <label htmlFor="account-name">Nombre</label>
              <Input
                id="account-name" name="name" autoComplete="name" maxLength={100}
                defaultValue={actionData?.name} aria-invalid={invalidField("name")}
                aria-describedby={invalidField("name") ? "account-name-error" : undefined} required
              />
              {fieldError("name")}
            </div>
          )}

          {view !== "restablecer" && (
            <div className="account-field">
              <label htmlFor="account-email">Correo electrónico</label>
              <Input
                id="account-email" name="email" type="email" inputMode="email" maxLength={254}
                autoComplete={view === "recuperar" ? "email" : "username"} autoCapitalize="none"
                spellCheck={false} defaultValue={actionData?.email} aria-invalid={invalidField("email")}
                aria-describedby={invalidField("email") ? "account-email-error" : undefined} required
              />
              {fieldError("email")}
            </div>
          )}

          {view !== "recuperar" && (
            <PasswordFields
              view={view}
              passwordError={actionData?.field === "password" ? actionData.message : undefined}
              confirmationError={actionData?.field === "passwordConfirmation" ? actionData.message : undefined}
            />
          )}

          <Button className="account-button" type="submit">{submitLabels[view]}</Button>
        </Form>

        {(view === "acceso" || view === "registro") && (
          <Form className="account-google" method="post" action={formPaths[view] ? formPaths[view] + invitationQuery : undefined} aria-label="Acceso con Google" reloadDocument>
            {invitation && <input type="hidden" name="invitation" value={invitation} />}
            <Button className="account-button" variant="secondary" type="submit" name="intent" value="google">
              Continuar con Google
            </Button>
          </Form>
        )}

        <div className="account-links">
          {view === "acceso" ? (
            <>
              <Link to={registerPath + invitationQuery}>Crear cuenta</Link>
              {!invalidRecovery && <Link to={forgotPasswordPath}>Olvidé mi contraseña</Link>}
            </>
          ) : (
            <Link to={accountPath}>Volver a iniciar sesión</Link>
          )}
        </div>
      </div>
    </section>
  );
}
