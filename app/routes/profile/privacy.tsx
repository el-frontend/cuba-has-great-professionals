import { Button } from "../../components/ui/button";
import { useEffect } from "react";
import { Form, Link, redirect } from "react-router";
import { readOwnProfile } from "../../../workers/modules/profiles/profiles";
import {
  readPrivacy,
  consentEvidence,
  requestProfileRemoval,
} from "../../../workers/modules/profiles/privacy";
import { profileStorageScope } from "../../../workers/modules/profiles/routes";
import { invalid, ProfileError, requireProfileId } from "../../../workers/modules/profiles/model";
import { profileContext, privateHeaders, formError } from "./shared.server";
import { ProfilePage } from "./layout";
import type { Route } from "./+types/privacy";
export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args);
  const [state, p, scope] = await Promise.all([
    readPrivacy(env, actor.userId),
    readOwnProfile(env, actor.userId),
    profileStorageScope(actor.userId),
  ]);
  return {
    ...state,
    profile: p
      ? { id: p.id, revision: p.revision, projects: p.projects.map(({ id, name }) => ({ id, name })) }
      : null,
    scope,
  };
}
export async function action(args: Route.ActionArgs) {
  const { env, actor } = await profileContext(args);
  try {
    const form = await args.request.formData();
    if (form.get("accountScope") !== (await profileStorageScope(actor.userId)))
      throw new ProfileError(403, "account_changed", "La cuenta cambió. Abre de nuevo tu perfil.");
    if (form.get("intent") === "removal" && form.get("confirm") === "yes")
      await requestProfileRemoval(
        env,
        actor.userId,
        new Date(),
        requireProfileId(form.get("expectedProfileId")),
      );
    else if (form.get("intent") === "consent")
      await consentEvidence(env, actor.userId, String(form.get("id")), form.get("consent") === "yes");
    else throw invalid("Confirma que deseas solicitar la eliminación.");
    return redirect("/perfil/privacidad", { headers: privateHeaders });
  } catch (error) {
    return formError(error);
  }
}
export function headers() {
  return privateHeaders;
}
export default function Privacy({ loaderData: p, actionData }: Route.ComponentProps) {
  useEffect(() => {
    if (p.removal)
      try {
        sessionStorage.removeItem("elf:profile:draft:" + p.scope);
      } catch {}
  }, [p.removal, p.scope]);
  return (
    <ProfilePage title="Privacidad del perfil">
      {actionData && <p role="alert">{actionData.message}</p>}
      {p.removal ? (
        <p role="status">
          Solicitaste la eliminación el {p.removal.requestedAt.slice(0, 10)}. La visibilidad, el contacto y el
          acceso al CV están desactivados mientras se completa la limpieza.
        </p>
      ) : !p.profile ? (
        <p>
          Aún no tienes un perfil guardado. <Link to="/perfil">Crear mi perfil</Link>
        </p>
      ) : (
        <>
          <section>
            <h2>Corregir mis datos</h2>
            <p>
              Puedes actualizar tu información, pausar tu visibilidad y retirar el permiso de contacto en el{" "}
              <Link to="/perfil">editor del perfil</Link>.
            </p>
          </section>
          <section className="profile-section">
            <h2>Comprobaciones</h2>
            <p>
              Elige qué datos comprobados pueden ver las empresas verificadas cuando tu perfil esté visible.
            </p>
            <details>
              <summary>Datos para solicitar una comprobación</summary>
              <p>
                Identificador del perfil · {p.profile.id}
                <br />
                Revisión · {p.profile.revision}
              </p>
              {p.profile.projects.length > 0 && (
                <ul>
                  {p.profile.projects.map((project) => (
                    <li key={project.id}>
                      {project.name} · {project.id}
                    </li>
                  ))}
                </ul>
              )}
            </details>
            {p.evidence.length === 0 && <p>Aún no hay comprobaciones para revisar.</p>}
            {p.evidence.map((e) => (
              <div className="profile-card" key={e.id}>
                <h3>{e.projectName ?? e.value}</h3>
                {e.projectName && <p>{e.value}</p>}
                <p>
                  {e.scope} · {e.verifiedAt.slice(0, 10)}
                </p>
                <Form method="post">
                  <input type="hidden" name="accountScope" value={p.scope} />
                  <input type="hidden" name="intent" value="consent" />
                  <input type="hidden" name="id" value={e.id} />
                  <input type="hidden" name="consent" value={e.consent ? "no" : "yes"} />
                  <Button type="submit">{e.consent ? "Retirar permiso" : "Compartir comprobación"}</Button>
                </Form>
              </div>
            ))}
          </section>
          <section className="profile-section">
            <h2>Eliminar mi perfil</h2>
            <p>
              Al solicitar la eliminación se retira el perfil de las búsquedas y se bloquean el contacto y el
              acceso al CV. El equipo confirma la limpieza del perfil y sus documentos.
            </p>
            <Form method="post">
              <input type="hidden" name="accountScope" value={p.scope} />
              <input type="hidden" name="intent" value="removal" />
              <input type="hidden" name="expectedProfileId" value={p.profile.id} />
              <label className="check">
                <input required type="checkbox" name="confirm" value="yes" />
                Quiero eliminar mi perfil profesional
              </label>
              <Button type="submit" variant="secondary">Solicitar eliminación</Button>
            </Form>
          </section>
        </>
      )}
    </ProfilePage>
  );
}
