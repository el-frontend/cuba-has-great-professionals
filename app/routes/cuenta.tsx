import { Form, Link, useNavigation } from "react-router";
import { useEffect, useRef } from "react";
import { accountPath, maximumPasswordLength, minimumPasswordLength } from "../../workers/auth/policy.ts";
import { cloudflareContext } from "../worker-context.server";
import { clearProfileDraftOnLogout } from "../profile-draft-storage";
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

export default function Cuenta({ loaderData, actionData }: Route.ComponentProps) {
  const { view, email, operator, draftScope, notice, token, invitation, invalidRecovery } = loaderData;
  const invitationQuery = invitation ? `?invitacion=${invitation}` : "";
  const navigation = useNavigation();
  const loggingOut = useRef<string | null>(null);
  const isNewPassword = view === "registro" || view === "restablecer";
  const heading = email ? "Mi cuenta" : headings[view];

  useEffect(() => {
    if (navigation.state !== "idle" || !loggingOut.current) return;
    const scope = loggingOut.current;
    loggingOut.current = null;
    if (!email && !actionData?.message) clearProfileDraftOnLogout(scope);
  }, [actionData, email, navigation.state]);

  function fieldError(field: "name" | "email" | "password") {
    if (actionData?.field !== field) return null;
    return <p className="account-error" id={`account-${field}-error`} role="alert">{actionData.message}</p>;
  }

  function invalidField(field: "name" | "email" | "password") {
    return actionData?.field === field || undefined;
  }

  return (
    <section className="shell account" aria-labelledby="account-heading">
      <title>{heading} | ElFrontend Talento</title>
      <h1 id="account-heading">{heading}</h1>

      {notice && (
        <p className="account-notice" role="status">
          {notice}{invalidRecovery && <> <Link to={forgotPasswordPath}>Solicitar otro enlace</Link></>}
        </p>
      )}
      {actionData?.message && !actionData.field && <p className="account-error" role="alert">{actionData.message}</p>}

      {email ? (
        <>
          <p className="account-email">{email}</p>
          <div className="account-links">
            <Link to="/perfil">Mi perfil profesional</Link>
            <Link to="/organizaciones">Mis organizaciones</Link>
            <Link to="/perfil/contactos">Conversaciones</Link>
            <Link to="/perfil/evaluaciones">Mis evaluaciones</Link>
            {operator && <>
              <Link to="/admin/directorio">Moderar directorio</Link>
              <Link to="/admin/perfiles">Revisar perfiles</Link>
              <Link to="/admin/empresas">Verificar empresas</Link>
              <Link to="/admin/contactos">Revisar reportes de contacto</Link>
              <Link to="/operaciones/evaluaciones">Evaluaciones de ElFrontend</Link>
            </>}
          </div>
          <Form method="post" action={accountPath} aria-labelledby="account-heading"
            onSubmit={() => { loggingOut.current = draftScope; }}>
            <button className="account-button" type="submit" name="intent" value="salir">Cerrar sesión</button>
          </Form>
        </>
      ) : (
        <>
          <Form className="account-form" key={view} method="post" action={formPaths[view] ? formPaths[view] + invitationQuery : undefined} aria-labelledby="account-heading">
            <input type="hidden" name="intent" value={view} />
            {invitation && <input type="hidden" name="invitation" value={invitation} />}
            {token && <input type="hidden" name="token" value={token} />}

            {view === "registro" && (
              <div className="account-field">
                <label htmlFor="account-name">Nombre</label>
                <input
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
                <input
                  id="account-email" name="email" type="email" inputMode="email" maxLength={254}
                  autoComplete={view === "recuperar" ? "email" : "username"} autoCapitalize="none"
                  spellCheck={false} defaultValue={actionData?.email} aria-invalid={invalidField("email")}
                  aria-describedby={invalidField("email") ? "account-email-error" : undefined} required
                />
                {fieldError("email")}
              </div>
            )}

            {view !== "recuperar" && (
              <div className="account-field">
                <label htmlFor="account-password">{view === "restablecer" ? "Nueva contraseña" : "Contraseña"}</label>
                <input
                  id="account-password" name="password" type="password"
                  autoComplete={isNewPassword ? "new-password" : "current-password"}
                  minLength={isNewPassword ? minimumPasswordLength : undefined} maxLength={maximumPasswordLength}
                  aria-invalid={invalidField("password")}
                  aria-describedby={invalidField("password") ? "account-password-error" : isNewPassword ? "account-password-length" : undefined}
                  required
                />
                {fieldError("password")}
                {isNewPassword && !invalidField("password") && (
                  <p className="account-hint" id="account-password-length">Usa al menos {minimumPasswordLength} caracteres.</p>
                )}
              </div>
            )}

            <button className="account-button" type="submit">{submitLabels[view]}</button>
          </Form>

          {(view === "acceso" || view === "registro") && (
            <Form className="account-google" method="post" action={formPaths[view] ? formPaths[view] + invitationQuery : undefined} aria-label="Acceso con Google" reloadDocument>
              {invitation && <input type="hidden" name="invitation" value={invitation} />}
              <button className="account-button account-button-secondary" type="submit" name="intent" value="google">
                Continuar con Google
              </button>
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
        </>
      )}
    </section>
  );
}
