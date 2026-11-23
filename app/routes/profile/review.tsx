import { Link, Form, redirect } from "react-router";
import {
  listRemovals,
  recordProfileEvidence,
  resolveProfileRemoval,
} from "../../../workers/modules/profiles/privacy";
import { invalid } from "../../../workers/modules/profiles/model";
import { profileContext, privateHeaders, formError } from "./shared.server";
import { ProfilePage } from "./layout";
import type { Route } from "./+types/review";
export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args, true);
  return {
    items: await listRemovals(env, actor),
    recorded: new URL(args.request.url).searchParams.get("registro") === "guardado",
  };
}
export async function action(args: Route.ActionArgs) {
  const { env, actor } = await profileContext(args, true);
  try {
    const form = await args.request.formData();
    const value = (name: string) => String(form.get(name) ?? "");
    if (value("intent") === "resolve") await resolveProfileRemoval(env, actor, value("id"), form.has("evaluationMaterialsReviewed"));
    else if (value("intent") === "evidence") {
      await recordProfileEvidence(env, actor, value("profileId"), {
        profileRevision: Number(value("revision")),
        field: value("field"),
        value: value("value"),
        scope: value("scope"),
      });
      return redirect("/admin/perfiles?registro=guardado", { headers: privateHeaders });
    } else throw invalid("Revisa la operación.");
    return redirect("/admin/perfiles", { headers: privateHeaders });
  } catch (error) {
    return formError(error);
  }
}
export function headers() {
  return privateHeaders;
}
export default function Review({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <ProfilePage title="Revisión de perfiles" admin>
      {actionData && <p role="alert">{actionData.message}</p>}
      <section>
        <h2>Registrar comprobación</h2>
        <Form method="post">
          <input type="hidden" name="intent" value="evidence" />
          <div className="grid">
            <label>
              Identificador del perfil
              <input name="profileId" required />
            </label>
            <label>
              Revisión comprobada
              <input type="number" name="revision" min={1} required />
            </label>
          </div>
          <label>
            Dato comprobado
            <select name="field">
              {Object.entries({
                displayName: "Nombre",
                primaryRole: "Rol",
                skills: "Habilidad",
                projects: "Proyecto (identificador o URL única)",
                links: "URL profesional",
                level: "Nivel",
                languages: "Idioma y dominio",
                timeZone: "Zona horaria",
                availableFrom: "Disponibilidad",
                modalities: "Modalidad",
              }).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Valor tal como aparece en el perfil
            <input name="value" required />
          </label>
          <label>
            Alcance de la comprobación
            <textarea name="scope" maxLength={600} required />
          </label>
          <button>Registrar comprobación</button>
        </Form>
        {loaderData.recorded && (
          <p role="status">Comprobación registrada. La persona puede revisar el permiso en su perfil.</p>
        )}
      </section>
      <section className="profile-section">
        <h2>Solicitudes de eliminación</h2>
        {!loaderData.items.length && <p>No hay solicitudes.</p>}
        {loaderData.items.map((item) => (
          <div key={item.id} className="profile-card">
            <h3>Solicitud del {item.requestedAt.slice(0, 10)}</h3>
            <p>{item.id}</p>
            {item.resolvedAt ? (
              <p>Resuelta el {item.resolvedAt.slice(0, 10)}</p>
            ) : (
              <>
                <p>Documentos pendientes de limpieza · {item.pendingDocuments}</p>
                {!!item.hasPendingContactReport && <p><Link to="/admin/contactos">Revisar el reporte de contacto pendiente</Link></p>}
                <Form method="post">
                  <input type="hidden" name="id" value={item.id} />
                  <input type="hidden" name="intent" value="resolve" />
                  {!!item.evaluationCaseIds.length && <>
                    <p>Hay materiales con permiso propio de evaluación. Revisa su alcance con el evaluador asignado.</p>
                    <ul>{item.evaluationCaseIds.map((id) => <li key={id}><Link to={`/operaciones/evaluaciones/${id}`}>Evaluación {id}</Link></li>)}</ul>
                    <label><input type="checkbox" name="evaluationMaterialsReviewed" required /> Revisé los materiales de las evaluaciones vinculadas</label>
                  </>}
                  <button disabled={item.pendingDocuments > 0 || !!item.hasPendingContactReport}>Confirmar eliminación</button>
                </Form>
              </>
            )}
          </div>
        ))}
      </section>
    </ProfilePage>
  );
}
