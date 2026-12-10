import { PageTrail, Workspace } from "../../components/editorial/navigation";
import { EditorialResult } from "../../components/editorial/cards";
import { useEffect, useId, useRef, useState } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { readActor, isOperator } from "../../../workers/auth/actor";
import { isTrustedAuthOrigin } from "../../../workers/auth/auth";
import {
  approveDirectoryModality, companyExpectation, createDirectoryCompany, directoryReviewFilters, listDirectoryReview, readDirectoryDraft, resolveContribution,
  saveDirectoryCompany, setDirectoryCompanyStatus,
} from "../../../workers/modules/directory/contributions";
import { DirectoryError, modalityKinds, type ModalityKind } from "../../../workers/modules/directory/directory";
import { Badge, Button, ButtonLink, EmptyState, FormSelect } from "../../components/ui";
import { cloudflareContext } from "../../worker-context.server";
import { readUrlEncodedForm } from "../../form-data.server";
import type { Route } from "./+types/review";
import { countryName, directoryDate, directoryFormHeaders, modalityLabels } from "./shared";
import "./directory.css";

const path = "/admin/directorio";
const statusLabels: Record<string, string> = {
  pending: "Pendiente", accepted: "Aprobado e incorporado", grouped: "Agrupado", discarded: "Descartado",
  draft: "Borrador", published: "Publicada", archived: "Archivada",
};
const notices: Record<string, string> = {
  resolved: "Guardaste la decisión sobre el aporte.",
  approved: "Guardaste la aprobación de la evidencia.",
  saved: "Guardaste el borrador de la ficha.",
  published: "Publicaste la revisión de la ficha.",
  archived: "Archivaste la ficha.",
};

export const headers = () => directoryFormHeaders;

const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const splitList = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
type ReviewFilters = ReturnType<typeof directoryReviewFilters>;

const routeTo = (id: string | null, notice?: string, filters: ReviewFilters = {}) => {
  const query = new URLSearchParams();
  if (id) query.set("ficha", id);
  if (notice) query.set("aviso", notice);
  if (filters.cursor) query.set("cursor", filters.cursor);
  if (filters.groupFor) query.set("aporte", filters.groupFor);
  if (filters.candidateQuery) query.set("buscar", filters.candidateQuery);
  if (filters.status) query.set("estado", filters.status);
  if (filters.kind) query.set("modalidad", filters.kind);
  if (filters.search) query.set("empresa", filters.search);
  return query.size ? `${path}?${query}` : path;
};

function draftFromForm(form: FormData) {
  const modalities = modalityKinds.flatMap((kind) => {
    const value = (key: string) => field(form, `${kind}-${key}`);
    if (!value("enabled")) return [];
    const vacancies = Array.from({ length: 10 }, (_, index) => ({
      title: value(`title-${index}`), url: value(`url-${index}`),
      reviewedAt: value(`reviewed-${index}`), expiresAt: value(`expires-${index}`),
      remove: value(`remove-${index}`),
    })).filter(({ remove, title, url, reviewedAt, expiresAt }) => !remove && (title || url || reviewedAt || expiresAt));
    return [{
      kind, basis: value("basis"), reviewedAt: value("reviewedAt"), sourceUrl: value("sourceUrl"),
      sourcePublic: Boolean(value("sourcePublic")), publicSummary: value("publicSummary"),
      roles: splitList(value("roles")), destinationCountries: splitList(value("destinationCountries")), vacancies,
    }];
  });
  return {
    name: field(form, "name"), countryCode: field(form, "countryCode"), sector: field(form, "sector"),
    siteUrl: field(form, "siteUrl"), careersUrl: field(form, "careersUrl"),
    note: field(form, "note"), modalities,
  };
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const actor = await readActor(env, request.headers);
  const params = new URL(request.url).searchParams;
  const filters = directoryReviewFilters(params);
  filters.status ??= "pending";
  const observe = params.get("aviso") ?? "";
  const notice = Object.hasOwn(notices, observe) ? notices[observe] : null;
  if (!actor) return data({ review: null, draft: null, access: "account", notice, filters }, { status: 401 });
  if (!await isOperator(env, actor)) return data({ review: null, draft: null, access: "operator", notice, filters }, { status: 403 });
  try {
    const id = params.get("ficha");
    const [review, draft] = await Promise.all([
      listDirectoryReview(env, actor, new Date(), filters),
      id ? readDirectoryDraft(env, actor, id) : null,
    ]);
    return data({ review, draft, access: null, notice, filters });
  } catch (error) {
    if (!(error instanceof DirectoryError)) throw error;
    throw data(null, { status: error.status, headers: directoryFormHeaders });
  }
}

export async function action({ context, request }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const fail = (message: string, status: number) => data({ message }, { status, headers: directoryFormHeaders });
  if (!isTrustedAuthOrigin(env, request)) return fail("Haz el cambio desde Talento Cubano.", 403);
  const actor = await readActor(env, request.headers);
  if (!actor) return fail("Inicia sesión para continuar.", 401);
  const form = await readUrlEncodedForm(request);
  if (!form) return fail("Revisa los datos e inténtalo de nuevo.", 400);

  const now = new Date();
  const id = field(form, "companyId");
  const intent = field(form, "intent");
  const revision = Number(field(form, "revision"));
  const back = (companyId: string | null, notice: string) =>
    redirect(routeTo(companyId, notice), { status: 303, headers: directoryFormHeaders });
  try {
    if (intent === "resolve") {
      const [companyId, targetRevision] = id.split(":");
      const resolution = {
        action: field(form, "resolution"), companyId, revision: Number(targetRevision),
        verified: form.get("verified") === "yes",
        groupedIntoId: field(form, "groupedIntoId"), note: field(form, "resolutionNote"),
      };
      await resolveContribution(env, actor, field(form, "contributionId"), resolution, now);
      return back(resolution.action === "accept" ? companyId : null, "resolved");
    }
    if (intent === "create") {
      const company = await createDirectoryCompany(env, actor, draftFromForm(form), now);
      return back(company.id, "saved");
    }
    if (!id || !Number.isSafeInteger(revision) || revision < 1) return fail("Selecciona una ficha y su revisión.", 400);
    if (intent === "save") {
      await saveDirectoryCompany(env, actor, id, revision, draftFromForm(form), now);
      return back(id, "saved");
    }
    if (intent === "approve-reference") {
      if (form.get("verified") !== "yes") return fail("Confirma que comprobaste la fuente.", 400);
      await approveDirectoryModality(env, actor, id, revision, field(form, "kind"), now);
      return back(id, "approved");
    }
    if (intent === "published" || intent === "archived") {
      const expectedVersion = field(form, "statusVersion");
      const expected = companyExpectation(revision, field(form, "expectedStatus"), expectedVersion ? Number(expectedVersion) : null);
      await setDirectoryCompanyStatus(env, actor, id, expected, intent, now, field(form, "archiveReason"));
      return back(id, intent);
    }
    return fail("Selecciona una acción para continuar.", 400);
  } catch (error) {
    if (error instanceof DirectoryError) return fail(error.message, error.status);
    throw error;
  }
}

type Review = Awaited<ReturnType<typeof listDirectoryReview>>;
type Draft = Awaited<ReturnType<typeof readDirectoryDraft>>;

function ContributionCard({ item, linked, focusHref }: {
  item: Review["contributions"][number];
  linked?: Review["companies"][number];
  focusHref?: string;
}) {
  const heading = useId();
  const matchNames = item.suggestedCompanies.map(({ name }) => name);
  return (
    <article className="directory-card" id={!focusHref && item.status !== "pending" ? "revisar-aporte" : undefined} aria-labelledby={heading}>
      <div className="directory-actions"><h3 id={heading}>{item.companyName}</h3>
        <Badge tone={item.status === "accepted" ? "success" : "muted"}>{statusLabels[item.status]}</Badge>
      </div>
      <p>{modalityLabels[item.kind]} · <time dateTime={item.createdAt}>{directoryDate(item.createdAt)}</time> · ID {item.id.slice(0, 8)}</p>
      {item.explanation && <p>{item.explanation}</p>}
      {item.sourceUrl && <p><a href={item.sourceUrl} rel="noreferrer">Abrir referencia de {item.companyName}</a></p>}
      {item.followUpEmail && <p>Correo de seguimiento · {item.followUpEmail}</p>}
      {matchNames.length > 0 && <p>Coincidencias de dominio · {matchNames.join(", ")}</p>}
      {linked && <p>Ficha relacionada · <Link to={routeTo(linked.id)}>{linked.name}</Link></p>}
      {item.groupedIntoName && <p>Aporte principal · {item.groupedIntoName} ({item.groupedIntoId?.slice(0, 8)})</p>}
      {item.closedAt && <p>Decisión del <time dateTime={item.closedAt}>{directoryDate(item.closedAt)}</time>
        {item.operatorName && ` · ${item.operatorName}`}
        {item.approvedRevision && ` · Incorporado a la revisión ${item.approvedRevision}`}
      </p>}
      {item.note && <p>Nota de revisión · {item.note}</p>}
      {focusHref && <ButtonLink to={focusHref}>Revisar aporte</ButtonLink>}
    </article>
  );
}

function ContributionDecision({ item, review, filters, companyId }: {
  item: NonNullable<Review["focused"]>; review: Review; filters: ReviewFilters; companyId: string | null;
}) {
  const heading = useId();
  return (
    <section id="revisar-aporte" className="directory-card" aria-labelledby={heading}>
      <h3 id={heading}>Decisión sobre {item.companyName}</h3>
      <search>
        <form action={path} method="get" className="directory-form" aria-label="Buscar aportes para agrupar">
          <input type="hidden" name="aporte" value={item.id} />
          {companyId && <input type="hidden" name="ficha" value={companyId} />}
          {filters.cursor && <input type="hidden" name="cursor" value={filters.cursor} />}
          {filters.status && <input type="hidden" name="estado" value={filters.status} />}
          {filters.kind && <input type="hidden" name="modalidad" value={filters.kind} />}
          {filters.search && <input type="hidden" name="empresa" value={filters.search} />}
          <label>Buscar por nombre de empresa o ID del aporte
            <input name="buscar" type="search" maxLength={120} defaultValue={filters.candidateQuery ?? ""} />
          </label>
          <Button variant="secondary" type="submit">Buscar aportes</Button>
        </form>
      </search>
      <Form method="post" action={routeTo(companyId, undefined, filters)} className="directory-form" aria-labelledby={heading}>
        <input type="hidden" name="intent" value="resolve" />
        <input type="hidden" name="contributionId" value={item.id} />
        <FormSelect label="Decisión" name="resolution" initialValue="" required options={[
          { value: "", label: "Elige una decisión", disabled: true },
          { value: "accept", label: "Aprobar e incorporar al borrador", disabled: !review.companies.some(company => company.status !== "archived" && company.revision !== company.publishedRevision) },
          { value: "group", label: "Agrupar con otro aporte", disabled: review.candidates.length === 0 },
          { value: "discard", label: "Descartar" },
        ]} />
        <FormSelect label="Ficha para incorporar el aporte" name="companyId" initialValue="" options={[
          { value: "", label: "Selecciona una ficha" },
          ...review.companies.map(company => ({
            value: `${company.id}:${company.revision}`, label: `${company.name} · Revisión ${company.revision}`,
            disabled: company.status === "archived" || company.revision === company.publishedRevision,
          })),
        ]} />
        <FormSelect label="Aporte principal para agrupar" name="groupedIntoId" initialValue="" options={[
          { value: "", label: review.candidates.length ? "Selecciona un aporte" : "No hay aportes que coincidan" },
          ...review.candidates.map(target => ({ value: target.id, label: `${target.companyName} (${target.id.slice(0, 8)})` })),
        ]} />
        <label className="directory-check">
          <input type="checkbox" name="verified" value="yes" />
          Comprobé la fuente y la afirmación de la modalidad en el borrador elegido.
        </label>
        <label>Nota de revisión (obligatoria al descartar)<textarea rows={2} maxLength={2000} name="resolutionNote" /></label>
        <Button type="submit">Guardar decisión</Button>
      </Form>
    </section>
  );
}

function ModalityEditor({ kind, modality }: { kind: ModalityKind; modality?: Draft["modalities"][number] }) {
  const [slots, setSlots] = useState(Math.max(1, modality?.vacancies.length ?? 0));
  return (
    <fieldset className="directory-form">
      <legend>{modalityLabels[kind]}</legend>
      <label className="directory-check"><input type="checkbox" name={`${kind}-enabled`} defaultChecked={Boolean(modality)} /> Incluir esta modalidad</label>
      <div className="directory-edit-grid">
        <FormSelect label="Tipo de evidencia" name={`${kind}-basis`} initialValue={modality?.basis ?? "declared"} options={[
          { value: "declared", label: "Disposición declarada" },
          { value: "prior_hire", label: "Antecedente de contratación" },
        ]} />
        <label>Fecha de revisión
          <input type="date" name={`${kind}-reviewedAt`} defaultValue={modality?.reviewedAt?.slice(0, 10) ?? ""} />
        </label>
      </div>
      <label>Enlace de la fuente<input type="url" name={`${kind}-sourceUrl`} maxLength={2048} defaultValue={modality?.sourceUrl ?? ""} /></label>
      <label className="directory-check"><input type="checkbox" name={`${kind}-sourcePublic`} defaultChecked={modality?.sourcePublic ?? false} /> Aprobar el enlace para que aparezca en la ficha pública</label>
      <label>Resumen revisado para fuente confidencial
        <textarea name={`${kind}-publicSummary`} maxLength={1000} rows={2} defaultValue={modality?.publicSummary ?? ""} />
      </label>
      <label>Roles separados por comas<input name={`${kind}-roles`} maxLength={1200} defaultValue={modality?.roles.join(", ") ?? ""} /></label>
      {kind === "visa_sponsorship" && (
        <label>Países de destino (códigos de dos letras separados por comas)
          <input name={`${kind}-destinationCountries`} maxLength={100} defaultValue={modality?.destinationCountries.join(", ") ?? ""} />
        </label>
      )}
      <details open={Boolean(modality?.vacancies.length) || undefined}>
        <summary>Vacantes de {modalityLabels[kind]}</summary>
        {Array.from({ length: slots }, (_, index) => {
          const vacancy = modality?.vacancies[index];
          return (
            <fieldset className="directory-form" key={index}>
              <legend>Vacante {index + 1}</legend>
              <label>Puesto<input name={`${kind}-title-${index}`} maxLength={120} defaultValue={vacancy?.title ?? ""} /></label>
              <label>Enlace<input name={`${kind}-url-${index}`} type="url" maxLength={2048} defaultValue={vacancy?.url ?? ""} /></label>
              <div className="directory-edit-grid">
                <label>Fecha de confirmación<input name={`${kind}-reviewed-${index}`} type="date" defaultValue={vacancy?.reviewedAt.slice(0, 10) ?? ""} /></label>
                <label>Vencimiento (opcional)<input name={`${kind}-expires-${index}`} type="date" defaultValue={vacancy?.expiresAt?.slice(0, 10) ?? ""} /></label>
              </div>
              {vacancy && <label className="directory-check"><input type="checkbox" name={`${kind}-remove-${index}`} /> Retirar vacante de esta revisión</label>}
            </fieldset>
          );
        })}
        {slots < 10 && <Button type="button" variant="secondary" onClick={() => setSlots(slots + 1)}>Añadir otra vacante</Button>}
      </details>
    </fieldset>
  );
}

function CompanyEditor({ draft }: { draft: Draft | null }) {
  const navigation = useNavigation();
  const target = routeTo(draft?.id ?? null);
  const busy = navigation.state === "submitting";
  return (
    <section className="directory-card" id="editor-ficha">
      <h2 id="directory-editor-heading">{draft ? `Editar ${draft.name}` : "Crear borrador de ficha"}</h2>
      {draft && (
        <p>{statusLabels[draft.status]} · Revisión {draft.revision}
          {draft.status === "published" && (draft.publishedRevision === draft.revision ?
            " · Esta es la revisión publicada" : ` · En el directorio se muestra la revisión ${draft.publishedRevision}`)}
        </p>
      )}
      <Form method="post" action={target} className="directory-form" aria-labelledby="directory-editor-heading">
        <input type="hidden" name="intent" value={draft ? "save" : "create"} />
        <input type="hidden" name="companyId" value={draft?.id ?? ""} />
        <input type="hidden" name="revision" value={draft?.revision ?? ""} />
        <label>Nombre de la empresa<input name="name" autoComplete="organization" required maxLength={120} defaultValue={draft?.name ?? ""} /></label>
        <div className="directory-edit-grid">
          <label>País (código de dos letras)
            <input name="countryCode" autoCapitalize="characters" pattern="[A-Za-z]{2}" required maxLength={2} defaultValue={draft?.countryCode ?? ""} />
          </label>
          <label>Sector<input name="sector" required maxLength={100} defaultValue={draft?.sector ?? ""} /></label>
        </div>
        <div className="directory-edit-grid">
          <label>Sitio oficial<input name="siteUrl" type="url" required maxLength={2048} defaultValue={draft?.siteUrl ?? ""} /></label>
          <label>Empleo oficial (opcional)<input name="careersUrl" type="url" maxLength={2048} defaultValue={draft?.careersUrl ?? ""} /></label>
        </div>
        <label>Nota interna (opcional)<textarea name="note" rows={2} maxLength={2000} defaultValue={draft?.note ?? ""} /></label>
        {modalityKinds.map((kind) => <ModalityEditor key={kind} kind={kind} modality={draft?.modalities.find((modality) => modality.kind === kind)} />)}
        <Button disabled={busy} type="submit">Guardar borrador</Button>
      </Form>
      {draft && draft.modalities.length > 0 && (
        <section className="directory-card" aria-labelledby="directory-evidence">
          <h3 id="directory-evidence">Evidencias de la revisión guardada</h3>
          {draft.modalities.map(modality => (
            <div key={modality.kind}>
              <h4>{modalityLabels[modality.kind]}</h4>
              <p>{modality.approved ? "Evidencia aprobada" : "Pendiente de aprobación"}</p>
              {modality.sourceUrl && <p><a href={modality.sourceUrl} rel="noreferrer">Consultar la fuente guardada</a></p>}
              {!modality.approved && draft.publishedRevision !== draft.revision && (
                <Form method="post" action={target} className="directory-form" aria-label={`Aprobar evidencia de ${modalityLabels[modality.kind]}`}>
                  <input type="hidden" name="intent" value="approve-reference" />
                  <input type="hidden" name="companyId" value={draft.id} />
                  <input type="hidden" name="revision" value={draft.revision} />
                  <input type="hidden" name="kind" value={modality.kind} />
                  <label className="directory-check"><input type="checkbox" name="verified" value="yes" required />
                    Comprobé la fuente, la fecha y el alcance de la evidencia.
                  </label>
                  <Button type="submit" disabled={busy}>Aprobar evidencia</Button>
                </Form>
              )}
            </div>
          ))}
        </section>
      )}
      {draft?.preview && (
        <details className="directory-history">
          <summary>Vista previa pública de la ficha</summary>
          <h3>{draft.preview.name}</h3>
          <p>{countryName(draft.preview.countryCode)} · {draft.preview.sector}</p>
          <p><a href={draft.preview.siteUrl} rel="noreferrer">Sitio oficial</a></p>
          {draft.preview.careersUrl && <p>Enlace de empleo: {draft.preview.careersUrl}</p>}
          {draft.preview.modalities.map(modality => <div key={modality.kind}>
            <h4>{modalityLabels[modality.kind]}</h4>
            <p>{modality.basis === "declared" ? "Disposición declarada" : "Antecedente de contratación"}</p>
            {modality.reviewedAt && <p>Fecha de revisión: {directoryDate(modality.reviewedAt)}</p>}
            {modality.publicSummary && <p>{modality.publicSummary}</p>}
            {modality.sourceUrl && <p><a href={modality.sourceUrl} rel="noreferrer">Consultar la fuente</a></p>}
            {modality.roles.length > 0 && <p>Roles: {modality.roles.join(", ")}</p>}
            {modality.destinationCountries.length > 0 && <p>Destinos: {modality.destinationCountries.map(countryName).join(", ")}</p>}
            {modality.activeVacancies.length > 0 && <ul>{modality.activeVacancies.map(vacancy => (
              <li key={vacancy.url}><a href={vacancy.url} rel="noreferrer">{vacancy.title}</a></li>
            ))}</ul>}
          </div>)}
        </details>
      )}
      {draft && draft.history.length > 0 && (
        <details className="directory-history">
          <summary>Historial de publicación</summary>
          <ol>
            {draft.history.map((event) => (
              <li key={event.id}>
                {statusLabels[event.status]} · Revisión {event.revision} · <time dateTime={event.at}>{directoryDate(event.at)}</time>
                {event.operatorName && ` · ${event.operatorName}`}
                {event.reason && <p>Motivo: {event.reason}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {draft && (
        <Form method="post" action={target} className="directory-actions directory-status-form" aria-label="Cambiar el estado de la ficha">
          <input type="hidden" name="companyId" value={draft.id} />
          <input type="hidden" name="revision" value={draft.revision} />
          <input type="hidden" name="expectedStatus" value={draft.status} />
          <input type="hidden" name="statusVersion" value={draft.statusVersion} />
          {(draft.status !== "published" || draft.publishedRevision !== draft.revision) &&
            <Button disabled={busy} type="submit" name="intent" value="published">Publicar revisión guardada</Button>}

          {draft.status === "published" && <Link to={`/empresas/${draft.slug}`}>Abrir ficha pública</Link>}
        </Form>
      )}
      {draft && draft.status !== "archived" && (
        <Form method="post" action={target} className="directory-form" aria-label="Archivar ficha">
          <input type="hidden" name="companyId" value={draft.id} />
          <input type="hidden" name="revision" value={draft.revision} />
          <input type="hidden" name="expectedStatus" value={draft.status} />
          <input type="hidden" name="statusVersion" value={draft.statusVersion} />
          <label>Motivo del retiro<textarea name="archiveReason" rows={2} maxLength={2000} required /></label>
          <Button disabled={busy} variant="secondary" type="submit" name="intent" value="archived">Archivar ficha</Button>
        </Form>
      )}
    </section>
  );
}

export default function DirectoryReview({ loaderData, actionData }: Route.ComponentProps) {
  const { review, draft, access, notice, filters } = loaderData;
  const companyId = draft?.id ?? null;
  const companiesById = new Map(review?.companies.map((company) => [company.id, company]));
  const linkedCompany = (id: string | null) => id ? companiesById.get(id) : undefined;
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (actionData?.message) alert.current?.focus();
  }, [actionData]);
  const focused = review?.focused;
  const queuePath = routeTo(null, undefined, { ...filters, groupFor: undefined, candidateQuery: undefined });
  const title = "Referencias";
  const detail = focused?.companyName ?? draft?.name;
  const content = (
    <section className="shell directory directory-admin">
      <title>{`${detail ?? title} | Talento Cubano`}</title>
      <PageTrail title={detail ?? title} parent={detail ? { label: title, to: queuePath } : access ? { label: "Mi cuenta", to: "/cuenta" } : undefined} />
      <header className="editorial-heading directory-heading">
        <div>
          <h1>{detail ?? title}</h1>
          {!access && <p>{focused ? "Comprueba la fuente y registra una decisión sobre el aporte."
            : draft ? `Revisión ${draft.revision} de la ficha del directorio.`
            : "Revisa aportes de la comunidad y comprueba las fuentes antes de publicar una ficha."}</p>}
        </div>
        {review && <ButtonLink to={`${path}#editor-ficha`} variant={detail ? "secondary" : "primary"}>Crear una ficha</ButtonLink>}
      </header>
      {actionData?.message && <p className="directory-alert" role="alert" ref={alert} tabIndex={-1}>{actionData.message}</p>}
      {notice && <p className="directory-notice" role="status">{notice}</p>}
      {access === "account" && <p><Link to="/cuenta">Inicia sesión</Link> para acceder a la moderación.</p>}
      {access === "operator" && <p>Tu cuenta necesita permiso de operador para acceder a la moderación.</p>}
      {review && (
        <div className="editorial-stack">
          {focused && <div className="editorial-columns directory-focus">
            <ContributionCard item={focused} linked={linkedCompany(focused.companyId)} />
            {focused.status === "pending"
              ? <ContributionDecision key={focused.id} item={focused} review={review} filters={filters} companyId={companyId} />
              : <section className="editorial-panel"><h2>Resolución</h2><p>{statusLabels[focused.status]}</p>
                {focused.note && <p>{focused.note}</p>}</section>}
          </div>}
          {draft && <CompanyEditor key={`${draft.id}:${draft.revision}`} draft={draft} />}
          <div className="editorial-columns">
            <section className="editorial-panel" aria-labelledby="directory-queue">
              <h2 id="directory-queue">Aportes al directorio</h2>
              <search>
                <Form action={path} method="get" className="directory-form" aria-label="Filtrar referencias"
                  key={JSON.stringify([filters.status, filters.kind, filters.search])}>
                  {companyId && <input type="hidden" name="ficha" value={companyId} />}
                  <label>Buscar por empresa<input type="search" name="empresa" maxLength={120} defaultValue={filters.search ?? ""} /></label>
                  <div className="directory-edit-grid">
                    <FormSelect name="estado" label="Estado del aporte" initialValue={filters.status ?? "pending"} options={[
                      { value: "pending", label: "Pendientes" },
                      { value: "accepted", label: "Aprobados" },
                      { value: "grouped", label: "Agrupados" },
                      { value: "discarded", label: "Descartados" },
                      { value: "all", label: "Todos" },
                    ]} />
                    <FormSelect name="modalidad" label="Modalidad del aporte" initialValue={filters.kind ?? ""} options={[
                      { value: "", label: "Todas las modalidades" },
                      ...Object.entries(modalityLabels).map(([value, label]) => ({ value, label })),
                    ]} />
                  </div>
                  <Button type="submit" variant="secondary">Filtrar referencias</Button>
                </Form>
              </search>
              {review.contributions.length === 0 && <EmptyState title="Sin aportes" description="No hay aportes que coincidan con estos filtros." />}
              {review.contributions.filter(({ id }) => id !== focused?.id).map((item) => (
                <ContributionCard key={item.id} item={item} linked={linkedCompany(item.companyId)}
                  focusHref={`${routeTo(companyId, undefined, { ...filters, groupFor: item.id, candidateQuery: undefined })}#revisar-aporte`} />
              ))}
              {(filters.cursor || review.nextCursor) && <div className="directory-actions">
                {filters.cursor && <ButtonLink to={routeTo(companyId, undefined, { ...filters, cursor: undefined })}>Volver a la primera página</ButtonLink>}
                {review.nextCursor && <ButtonLink to={routeTo(companyId, undefined, { ...filters, cursor: review.nextCursor })}>Ver más aportes</ButtonLink>}
              </div>}
            </section>
            <aside className="editorial-stack" aria-label="Fichas y actividad">
              <section className="editorial-panel" aria-labelledby="directory-cards">
                <h2 id="directory-cards">Fichas del directorio</h2>
                {review.companies.length === 0 && <p>Aún no hay fichas.</p>}
                <ul className="editorial-results">{review.companies.map(company =>
                  <EditorialResult key={company.id} label={company.name} to={`${routeTo(company.id)}#editor-ficha`}
                    description={company.needsReview ? "Revalidación pendiente" : company.reviewedAt ? `Revisada el ${directoryDate(company.reviewedAt)}` : "Ficha del directorio"}
                    status={statusLabels[company.status]} tone={company.status === "published" ? "success" : "muted"} />
                )}</ul>
              </section>
              <section className="editorial-panel">
                <h2>Actividad del directorio</h2>
                <dl className="editorial-summary">
                  <div><dt>Aportes recibidos</dt><dd>{review.metrics.submitted}</dd></div>
                  <div><dt>Incorporados</dt><dd>{review.metrics.incorporated}</dd></div>
                  <div><dt>Clics a empleo</dt><dd>{review.metrics.careersClicks}</dd></div>
                </dl>
              </section>
            </aside>
          </div>
          {!draft && <CompanyEditor key="new" draft={draft} />}
        </div>
      )}
    </section>
  );
  return review ? <Workspace area="admin">{content}</Workspace> : content;
}
