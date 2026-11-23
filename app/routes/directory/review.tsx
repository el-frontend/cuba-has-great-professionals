import { useEffect, useId, useRef, useState } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { readActor, isOperator } from "../../../workers/auth/actor";
import { isTrustedAuthOrigin } from "../../../workers/auth/auth";
import {
  companyExpectation, createDirectoryCompany, directoryReviewFilters, listDirectoryReview, readDirectoryDraft, resolveContribution,
  saveDirectoryCompany, setDirectoryCompanyStatus,
} from "../../../workers/modules/directory/contributions";
import { DirectoryError, modalityKinds, type ModalityKind } from "../../../workers/modules/directory/directory";
import { cloudflareContext } from "../../worker-context.server";
import { readDirectoryForm } from "./forms.server";
import type { Route } from "./+types/review";
import { directoryDate, directoryFormHeaders, modalityLabels } from "./shared";
import "./directory.css";

const path = "/admin/directorio";
const statusLabels: Record<string, string> = {
  pending: "Pendiente", accepted: "Incorporado", grouped: "Agrupado", discarded: "Descartado",
  draft: "Borrador", published: "Publicada", archived: "Archivada",
};
const notices: Record<string, string> = {
  resolved: "Guardaste la decisión sobre el aporte.",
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
  if (!isTrustedAuthOrigin(env, request)) return fail("Haz el cambio desde ElFrontend Talento.", 403);
  const actor = await readActor(env, request.headers);
  if (!actor) return fail("Inicia sesión para continuar.", 401);
  const form = await readDirectoryForm(request);
  if (!form) return fail("Revisa los datos e inténtalo de nuevo.", 400);

  const now = new Date();
  const id = field(form, "companyId");
  const intent = field(form, "intent");
  const revision = Number(field(form, "revision"));
  const back = (companyId: string | null, notice: string) =>
    redirect(routeTo(companyId, notice), { status: 303, headers: directoryFormHeaders });
  try {
    if (intent === "resolve") {
      const resolution = {
        action: field(form, "resolution"), companyId: id,
        groupedIntoId: field(form, "groupedIntoId"), note: field(form, "resolutionNote"),
      };
      await resolveContribution(env, actor, field(form, "contributionId"), resolution, now);
      return back(resolution.action === "accept" ? id : null, "resolved");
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
    if (intent === "published" || intent === "archived") {
      const expectedVersion = field(form, "statusVersion");
      const expected = companyExpectation(revision, field(form, "expectedStatus"), expectedVersion ? Number(expectedVersion) : null);
      await setDirectoryCompanyStatus(env, actor, id, expected, intent, now);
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
    <article className="directory-card" aria-labelledby={heading}>
      <h3 id={heading}>{item.companyName}</h3>
      <p>{modalityLabels[item.kind]} · {statusLabels[item.status]} · <time dateTime={item.createdAt}>{directoryDate(item.createdAt)}</time> · ID {item.id.slice(0, 8)}</p>
      {item.explanation && <p>{item.explanation}</p>}
      {item.sourceUrl && <p><a href={item.sourceUrl} rel="noreferrer">Abrir referencia de {item.companyName}</a></p>}
      {item.followUpEmail && <p>Correo de seguimiento · {item.followUpEmail}</p>}
      {matchNames.length > 0 && <p>Coincidencias de dominio · {matchNames.join(", ")}</p>}
      {linked && <p>Ficha relacionada · <Link to={routeTo(linked.id)}>{linked.name}</Link></p>}
      {item.groupedIntoName && <p>Aporte principal · {item.groupedIntoName} ({item.groupedIntoId?.slice(0, 8)})</p>}
      {item.note && <p>Nota de revisión · {item.note}</p>}
      {item.status === "pending" && focusHref && <Link to={focusHref}>Revisar aporte</Link>}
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
          <label>Buscar por nombre de empresa o ID del aporte
            <input name="buscar" type="search" maxLength={120} defaultValue={filters.candidateQuery ?? ""} />
          </label>
          <button className="directory-secondary" type="submit">Buscar aportes</button>
        </form>
      </search>
      <Form method="post" action={routeTo(companyId, undefined, filters)} className="directory-form" aria-labelledby={heading}>
        <input type="hidden" name="intent" value="resolve" />
        <input type="hidden" name="contributionId" value={item.id} />
        <label>Decisión
          <select name="resolution" defaultValue="" required>
            <option value="">Elige una decisión</option>
            <option value="accept" disabled={review.companies.length === 0}>Incorporar a una ficha</option>
            <option value="group" disabled={review.candidates.length === 0}>Agrupar con otro aporte</option>
            <option value="discard">Descartar</option>
          </select>
        </label>
        <label>Ficha para incorporar el aporte
          <select name="companyId" defaultValue="">
            <option value="">Selecciona una ficha</option>
            {review.companies.map((company) => <option key={company.id} value={company.id}>{company.name} ({company.slug})</option>)}
          </select>
        </label>
        <label>Aporte principal para agrupar
          <select name="groupedIntoId" defaultValue="">
            <option value="">{review.candidates.length ? "Selecciona un aporte" : "No hay aportes que coincidan"}</option>
            {review.candidates.map((target) => <option key={target.id} value={target.id}>{target.companyName} ({target.id.slice(0, 8)})</option>)}
          </select>
        </label>
        <label>Nota de revisión (opcional)<textarea rows={2} maxLength={2000} name="resolutionNote" /></label>
        <button type="submit">Guardar decisión</button>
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
        <label>Tipo de evidencia
          <select name={`${kind}-basis`} defaultValue={modality?.basis ?? "declared"}>
            <option value="declared">Disposición declarada</option>
            <option value="prior_hire">Antecedente de contratación</option>
          </select>
        </label>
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
        {slots < 10 && <button type="button" className="directory-secondary" onClick={() => setSlots(slots + 1)}>Añadir otra vacante</button>}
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
        <button disabled={busy} type="submit">Guardar borrador</button>
      </Form>
      {draft && draft.history.length > 0 && (
        <details className="directory-history">
          <summary>Historial de publicación</summary>
          <ol>
            {draft.history.map((event) => (
              <li key={event.id}>
                {statusLabels[event.status]} · Revisión {event.revision} · <time dateTime={event.at}>{directoryDate(event.at)}</time>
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
            <button disabled={busy} type="submit" name="intent" value="published">Publicar revisión guardada</button>}
          {draft.status !== "archived" &&
            <button disabled={busy} className="directory-secondary" type="submit" name="intent" value="archived">Archivar ficha</button>}
          {draft.status === "published" && <Link to={`/empresas/${draft.slug}`}>Abrir ficha pública</Link>}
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
  return (
    <section className="shell directory">
      <title>Moderación del directorio | ElFrontend Talento</title>
      <header className="directory-heading"><h1>Moderación del directorio</h1></header>
      {actionData?.message && <p className="directory-alert" role="alert" ref={alert} tabIndex={-1}>{actionData.message}</p>}
      {notice && <p className="directory-notice" role="status">{notice}</p>}
      {access === "account" && <p><Link to="/cuenta">Inicia sesión</Link> para acceder a la moderación.</p>}
      {access === "operator" && <p>Tu cuenta necesita permiso de operador para acceder a la moderación.</p>}
      {review && (
        <>
          <p>{review.metrics.submitted} aportes recibidos · {review.metrics.incorporated} incorporados · {review.metrics.careersClicks} clics a empleo</p>
          <div className="directory-review">
            <section aria-labelledby="directory-queue">
              <h2 id="directory-queue">Aportes</h2>
              {review.contributions.length === 0 && <p>Aún no hay aportes.</p>}
              {review.focused && (
                <>
                  <ContributionCard item={review.focused} linked={linkedCompany(review.focused.companyId)} />
                  {review.focused.status === "pending" &&
                    <ContributionDecision key={review.focused.id} item={review.focused} review={review} filters={filters} companyId={companyId} />}
                </>
              )}
              {review.contributions.filter(({ id }) => id !== review.focused?.id).map((item) => (
                <ContributionCard key={item.id} item={item} linked={linkedCompany(item.companyId)}
                  focusHref={`${routeTo(companyId, undefined, { ...filters, groupFor: item.id, candidateQuery: undefined })}#revisar-aporte`} />
              ))}
              <div className="directory-actions">
                {filters.cursor && <Link to={routeTo(companyId)}>Volver a la primera página</Link>}
                {review.nextCursor && <Link to={routeTo(companyId, undefined, { cursor: review.nextCursor })}>Ver más aportes</Link>}
              </div>
            </section>
            <section aria-labelledby="directory-cards">
              <div className="directory-actions">
                <h2 id="directory-cards">Fichas</h2>
                <Link to={`${path}#editor-ficha`}>Crear una ficha</Link>
              </div>
              {review.companies.length === 0 && <p>Aún no hay fichas.</p>}
              <ul>
                {review.companies.map((company) => (
                  <li key={company.id}>
                    <Link to={`${routeTo(company.id)}#editor-ficha`}>{company.name}</Link> · {statusLabels[company.status]}
                    {company.reviewedAt && <> · Revisada el <time dateTime={company.reviewedAt}>{directoryDate(company.reviewedAt)}</time></>}
                    {company.needsReview && <> · <strong>Revalidación pendiente</strong></>}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <CompanyEditor key={draft ? `${draft.id}:${draft.revision}` : "new"} draft={draft} />
        </>
      )}
    </section>
  );
}
