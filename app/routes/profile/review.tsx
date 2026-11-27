import { EditorialResult } from "../../components/editorial/cards";
import { Link, Form, redirect } from "react-router";
import {
  listRemovals,
  recordProfileEvidence,
  resolveProfileRemoval,
} from "../../../workers/modules/profiles/privacy";
import { invalid } from "../../../workers/modules/profiles/model";
import { profileContext, privateHeaders, formError } from "./shared.server";
import { Button, ButtonLink, EmptyState, FormSelect, Notice, TextField, TextAreaField } from "../../components/ui";
import { ProfilePage } from "./layout";
import type { Route } from "./+types/review";
export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args, true);
  const items = await listRemovals(env, actor);
  const params = new URL(args.request.url).searchParams;
  return { items, selected: items.find(item => item.id === params.get("solicitud")),
    recorded: params.get("registro") === "guardado" };
}
export async function action(args: Route.ActionArgs) {
  const { env, actor } = await profileContext(args, true);
  try {
    const form = await args.request.formData();
    const value = (name: string) => String(form.get(name) ?? "");
    if (value("intent") === "resolve") {
      await resolveProfileRemoval(env, actor, value("id"), form.has("evaluationMaterialsReviewed"));
      return redirect(`/admin/perfiles?solicitud=${encodeURIComponent(value("id"))}`, { headers: privateHeaders });
    }
    if (value("intent") === "evidence") {
      await recordProfileEvidence(env, actor, value("profileId"), {
        profileRevision: Number(value("revision")),
        field: value("field"),
        value: value("value"),
        scope: value("scope"),
      });
      return redirect("/admin/perfiles?registro=guardado", { headers: privateHeaders });
    }
    throw invalid("Revisa la operación.");
  } catch (error) {
    return formError(error);
  }
}
export function headers() {
  return privateHeaders;
}
const formatDate = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });
const dateLabel = (date: string) => formatDate.format(new Date(date));
const base = "/admin/perfiles";
const evidenceFields = Object.entries({
  displayName: "Nombre", primaryRole: "Rol", skills: "Habilidad", projects: "Proyecto (identificador o URL única)",
  links: "URL profesional", level: "Nivel", languages: "Idioma y dominio", timeZone: "Zona horaria",
  availableFrom: "Disponibilidad", modalities: "Modalidad",
}).map(([value, label]) => ({ value, label }));

export default function Review({ loaderData: { items, selected, recorded }, actionData }: Route.ComponentProps) {
  const messages = actionData?.message && <Notice tone="error">{actionData.message}</Notice>;
  if (selected) {
    const { id, requestedAt, pendingDocuments, hasPendingContactReport, evaluationCaseIds, resolvedAt } = selected;
    return <ProfilePage title="Solicitud de eliminación" admin intro={`Solicitud #${id.slice(0, 8)} · ${dateLabel(requestedAt)}`}
      parent={{ label: "Revisión de perfiles", to: base }}>
      {messages}
      <div className="editorial-columns">
        <section className="editorial-panel">
          <h2>Estado de la solicitud</h2>
          <dl className="editorial-summary">
            <div><dt>Recibida</dt><dd>{dateLabel(requestedAt)}</dd></div>
            <div><dt>Estado</dt><dd role="status">{resolvedAt ? `Resuelta el ${dateLabel(resolvedAt)}` : "Pendiente"}</dd></div>
            {!resolvedAt && <div><dt>Documentos pendientes de limpieza</dt><dd>{pendingDocuments}</dd></div>}
          </dl>
          {!resolvedAt && !!hasPendingContactReport && <p><ButtonLink to="/admin/contactos">Revisar el reporte de contacto pendiente</ButtonLink></p>}
        </section>
        {!resolvedAt && <section className="editorial-panel">
          <h2>Resolver solicitud</h2>
          <Form method="post" className="editorial-stack" aria-label="Resolver solicitud de eliminación">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="intent" value="resolve" />
            {evaluationCaseIds.length > 0 && <>
              <p>Hay materiales con permiso propio de evaluación. Revisa su alcance con el evaluador asignado.</p>
              <ul>{evaluationCaseIds.map(caseId => <li key={caseId}><Link to={`/operaciones/evaluaciones/${caseId}`}>Evaluación {caseId}</Link></li>)}</ul>
              <label className="check"><input type="checkbox" name="evaluationMaterialsReviewed" required /> Revisé los materiales de las evaluaciones vinculadas</label>
            </>}
            <div><Button type="submit" disabled={pendingDocuments > 0 || !!hasPendingContactReport}>Confirmar eliminación</Button></div>
          </Form>
        </section>}
      </div>
    </ProfilePage>;
  }
  return <ProfilePage title="Revisión de perfiles" admin
    intro="Revisa solicitudes de privacidad y registra comprobaciones de los datos profesionales.">
    {messages}
    {recorded && <Notice tone="success">Comprobación registrada. La persona puede revisar el permiso en su perfil.</Notice>}
    <div className="editorial-columns">
      <section className="editorial-panel">
        <h2>Solicitudes de eliminación</h2>
        {items.length ? <ul className="editorial-results">{items.map(item =>
          <EditorialResult key={item.id} to={`${base}?solicitud=${encodeURIComponent(item.id)}`}
            label={`Solicitud #${item.id.slice(0, 8)}`} description={`Recibida el ${dateLabel(item.requestedAt)}`}
            status={item.resolvedAt ? "Resuelta" : "Pendiente"} tone={item.resolvedAt ? "success" : "muted"} icon="shield" />)}
        </ul> : <EmptyState title="Sin solicitudes" description="Las solicitudes de eliminación aparecerán aquí." />}
      </section>
      <section className="editorial-panel">
        <h2>Registrar comprobación</h2>
        <Form method="post" className="editorial-stack" aria-label="Registrar comprobación">
          <input type="hidden" name="intent" value="evidence" />
          <TextField label="Identificador del perfil" name="profileId" required />
          <TextField label="Revisión comprobada" name="revision" type="number" min={1} required />
          <FormSelect label="Dato comprobado" name="field" initialValue="displayName" options={evidenceFields} />
          <TextField label="Valor tal como aparece en el perfil" name="value" required />
          <TextAreaField label="Alcance de la comprobación" name="scope" maxLength={600} required />
          <div><Button type="submit">Registrar comprobación</Button></div>
        </Form>
      </section>
    </div>
  </ProfilePage>;
}
