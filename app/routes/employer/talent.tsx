import { PageTrail, Workspace } from "../../components/editorial/navigation";
import { useRef, useState } from "react";
import { data, Form, Link, redirect, useFetcher, useLocation, useNavigate } from "react-router";
import { Badge, Button, EmptyState, Icon, Notice, SearchField, Sheet, TextField } from "../../components/ui";
import { ProfileCard } from "../../components/portafolios/profile-card";
import type { SearchProfile } from "../../../workers/modules/profiles/model";
import type { OrganizationMembership } from "../../../workers/modules/companies/organizations";
import type { SearchCriterion } from "../../../workers/modules/search/criteria";
import type { SearchResults } from "../../../workers/modules/search/search";
import type { Route } from "./+types/talent";
import { employerApi, EmployerApiError, employerError, employerForm, employerSession, formValue, organizationApiPath, privateHeaders } from "./shared.server";
import { ActionLink, FormSelect, languageOptions, levelOptions, modalityOptions, SubmitButton, useEnhancedControls } from "./ui";
import "../../components/portafolios/gallery.css";
import "./talent.css";

const sortOptions = [
  { value: "", label: "Coincidencia" }, { value: "available", label: "Disponibles primero" },
];
const fields = [
  { name: "level", label: "Nivel", options: levelOptions },
  { name: "language", label: "Idioma", options: languageOptions },
  { name: "modality", label: "Modalidad", options: modalityOptions },
  { name: "sort", label: "Ordenar por", options: sortOptions },
] as const;
const suggestions = ["Accesibilidad", "Diseño de producto", "Frontend", "Figma", "Node.js", "React", "TypeScript"];

function searchValues(params: URLSearchParams) {
  return {
    q: params.get("q")?.trim() ?? "",
    level: params.get("level") ?? "",
    language: params.get("language") ?? "",
    modality: params.get("modality") ?? "",
    available_by: params.get("available_by") ?? "",
    sort: params.get("sort") ?? "",
    role: params.get("role")?.trim() ?? "",
    skill: params.get("skill")?.trim() ?? "",
    time_zone: params.get("time_zone")?.trim() ?? "",
  };
}

function portfolioPath(orgId: string) { return `/organizaciones/${encodeURIComponent(orgId)}/talento`; }

type Talent = { profile: SearchProfile; saved: boolean };
type TalentDetail = Talent & { cvAvailable: boolean };
type Match = SearchResults["complete"][number];

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  const apiPath = organizationApiPath(args.params.orgId);
  const parameters = new URL(args.request.url).searchParams;
  const values = searchValues(parameters);
  const saved = parameters.get("vista") === "guardados";
  const cursor = parameters.get("cursor") || undefined;
  const selected = parameters.get("perfil");
  try {
    const { organization } = await employerApi<{ organization: OrganizationMembership }>(args, apiPath);
    if (organization.status !== "verified")
      return redirect(`/organizaciones/${organization.id}`, { headers: privateHeaders });

    let complete: Talent[] = [];
    let partial: Talent[] = [];
    let nextCursor: string | null = null;
    let matches: Match[] = [];
    let searchError: string | null = null;
    try {
      if (saved) {
        const result = await employerApi<{ items: Talent[]; nextCursor: string | null }>(
          args, `${apiPath}/guardados${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        complete = result.items;
        nextCursor = result.nextCursor;
      } else {
        const { q, sort, ...filters } = values;
        const required: SearchCriterion[] = (Object.entries(filters) as [SearchCriterion["kind"], string][])
          .filter(([, value]) => !!value).map(([kind, value]) => ({ kind, value }));
        const preferred: SearchCriterion[] = sort === "available"
          ? [{ kind: "available_by", value: new Date().toISOString().slice(0, 10) }]
          : [];
        const result = await employerApi<SearchResults>(args, `${apiPath}/talento/buscar`, "POST", {
          criteria: { required, preferred, ...(q ? { q } : {}) }, page: { cursor, limit: 18 },
        });
        complete = result.complete;
        partial = result.partial;
        matches = [...result.complete, ...result.partial];
        nextCursor = result.nextCursor;
      }
    } catch (error) {
      if (error instanceof EmployerApiError && error.status === 400) searchError = error.message;
      else throw error;
    }

    let detail: TalentDetail | null = null;
    let unavailable = false;
    if (selected) {
      try {
        detail = await employerApi<TalentDetail>(args, `${apiPath}/talento/${encodeURIComponent(selected)}`);
      } catch (error) {
        if (!(error instanceof EmployerApiError) || ![400, 404].includes(error.status)) throw error;
        complete = complete.filter((entry) => entry.profile.id !== selected);
        partial = partial.filter((entry) => entry.profile.id !== selected);
        unavailable = true;
      }
    }
    // La ficha comprueba la visibilidad de nuevo antes de usar la evidencia de esta página.
    const criteria = matches.find((match) => match.profile.id === detail?.profile.id)?.evidence ?? [];
    return data({ organization, values, complete, partial, nextCursor, detail, unavailable, saved, criteria, searchError }, { headers: privateHeaders });
  } catch (error) {
    throw employerError(error);
  }
}

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  await employerSession(args);
  const path = `${organizationApiPath(args.params.orgId)}/guardados`;
  const profileId = formValue(form, "profileId");
  try {
    if (form.get("intent") === "save") await employerApi(args, path, "POST", { profileId });
    else if (form.get("intent") === "unsave") await employerApi(args, `${path}/${encodeURIComponent(profileId)}`, "DELETE");
    else return data({ message: "Elige una acción válida." }, { status: 400, headers: privateHeaders });
    if (args.request.headers.get("Sec-Fetch-Mode") === "navigate")
      return redirect(portfolioPath(args.params.orgId) + new URL(args.request.url).search, { headers: privateHeaders });
    return data({ message: null }, { headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

function updateQuery(url: URL, key: string, value: string | null) {
  const query = new URLSearchParams(url.searchParams);
  if (value) query.set(key, value);
  else query.delete(key);
  return url.pathname + (query.size ? `?${query}` : "");
}

function SearchForm({ base, values }: { base: string; values: ReturnType<typeof searchValues> }) {
  const [query, setQuery] = useState(values.q);
  const enhanced = useEnhancedControls();
  const advanced = !!(values.role || values.skill || values.time_zone);
  return (
    <search>
      <Form method="get" action={base} className="filter-panel" aria-label="Filtrar portafolios">
        <div className="filter-grid">
          <div className="filter-search">
            {enhanced ? <SearchField label="Puesto o tecnología" name="q" suggestions={suggestions} value={query}
              onChange={setQuery} placeholder="React, diseño…" maxLength={120} />
              : <TextField label="Puesto o tecnología" name="q" type="search" defaultValue={query} placeholder="React, diseño…" maxLength={120} />}
          </div>
          {fields.slice(0, 3).map(({ name, label, options }) => (
            <FormSelect key={name} name={name} label={label} options={options} initialValue={values[name]} />
          ))}
          <TextField label="Disponible antes de" name="available_by" type="date" defaultValue={values.available_by} />
        </div>
        <details className="portfolio-advanced" open={advanced || undefined}>
          <summary>Más filtros</summary>
          <div className="employer-form-grid">
            <TextField label="Rol" name="role" maxLength={120} defaultValue={values.role} />
            <TextField label="Habilidad" name="skill" maxLength={80} defaultValue={values.skill} />
            <TextField label="Zona horaria" name="time_zone" maxLength={80} defaultValue={values.time_zone} placeholder="America/Havana" />
          </div>
        </details>
        <div className="filter-actions">
          <FormSelect name="sort" label="Ordenar por" initialValue={values.sort} options={sortOptions} />
          <ActionLink variant="quiet" to={base}>Limpiar filtros</ActionLink>
          <SubmitButton><Icon name="search" /> Buscar perfiles</SubmitButton>
        </div>
      </Form>
    </search>
  );
}

function SaveProfile({ talent, action: formAction }: { talent: Talent; action: string }) {
  const fetcher = useFetcher<typeof action>();
  return (
    <fetcher.Form method="post" action={formAction}>
      <input type="hidden" name="profileId" value={talent.profile.id} />
      <Button type="submit" variant="icon" name="intent" value={talent.saved ? "unsave" : "save"}
        aria-label={`Guardar a ${talent.profile.displayName}`} aria-pressed={talent.saved} disabled={fetcher.state !== "idle"}>
        <Icon name={talent.saved ? "check" : "bookmark"} />
      </Button>
      {fetcher.data?.message && <span className="portfolio-save-error" role="alert">{fetcher.data.message}</span>}
    </fetcher.Form>
  );
}

const criterionLabels: Record<SearchCriterion["kind"], string> = {
  role: "Rol", skill: "Habilidad", level: "Nivel", modality: "Modalidad",
  language: "Idioma", time_zone: "Zona horaria", available_by: "Disponibilidad",
};

const searchLabels: Record<string, string> = { ...criterionLabels, q: "Búsqueda", sort: "Orden" };
function criterionValue(kind: string, value: string) {
  return fields.find((field) => field.name === kind)?.options.find((option) => option.value === value)?.label ?? value;
}

function PortfolioCover({ profile }: { profile: SearchProfile }) {
  const project = profile.projects[0];
  return (
    <div className="portfolio-cover" aria-hidden="true">
      <div className="portfolio-cover-window">
        <span className="portfolio-cover-bar"><i /><i /><i /></span>
        <strong>{project?.name ?? profile.primaryRole}</strong>
        <span>{(project?.technologies.length ? project.technologies : profile.skills).slice(0, 3).join(" · ")}</span>
      </div>
    </div>
  );
}

function ProfileDetails({ profile, criteria, orgId, cvAvailable }: {
  profile: SearchProfile; criteria: Match["evidence"]; orgId: string; cvAvailable: boolean;
}) {
  return (
    <div className="portfolio-detail">
      <div className="te-tag-row">
        {profile.level && <Badge>{criterionValue("level", profile.level)}</Badge>}
        {profile.availableFrom && <Badge tone="success">Desde {profile.availableFrom}</Badge>}
        {profile.languages.map((language) => <Badge key={`${language.code}:${language.level}`}>{criterionValue("language", language.code)} · {language.level}</Badge>)}
        {profile.modalities.map((mode) => <Badge key={mode}>{criterionValue("modality", mode)}</Badge>)}
      </div>
      {criteria.length > 0 && (
        <section>
          <h3>Coincidencias con tu búsqueda</h3>
          <ul className="employer-list">
            {criteria.map((criterion) => (
              <li className="employer-between" key={`${criterion.kind}:${criterion.value}:${criterion.required}`}>
                <span>{criterionLabels[criterion.kind]} · {criterionValue(criterion.kind, criterion.value)}</span>
                <Badge tone={criterion.status === "match" ? "success" : "muted"}>
                  {criterion.status === "match" ? "Coincide" : criterion.status === "unknown" ? "Por confirmar" : "No coincide"}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      {profile.projects.length > 0 && (
        <section>
          <h3>Proyectos</h3>
          <ul className="employer-list">
            {profile.projects.map((project) => (
              <li key={project.id}>
                <a href={project.url} rel="noreferrer" target="_blank">{project.name}</a>
                {profile.evidence.some((item) => item.field === `projects.${project.id}` && item.value === project.url)
                  && <> <Badge tone="success">Revisado por ElFrontend</Badge></>}
                {project.contribution && <p>{project.contribution}</p>}
                {project.outcome && <p>{project.outcome}</p>}
                {project.technologies.length > 0 && <div className="te-tag-row">{[...new Set(project.technologies)].map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {profile.links.length > 0 && (
        <section>
          <h3>Enlaces profesionales</h3>
          <ul>{profile.links.map((link) => <li key={link.kind}><a href={link.url} rel="noreferrer" target="_blank">{link.kind === "website" ? "Sitio web" : link.kind === "github" ? "GitHub" : link.kind === "linkedin" ? "LinkedIn" : "X"}</a></li>)}</ul>
        </section>
      )}
      {cvAvailable && <section>
        <h3>Currículum</h3>
        <ActionLink reloadDocument download
          to={`/api/empresas/${encodeURIComponent(orgId)}/talento/${encodeURIComponent(profile.id)}/cv`}>
          Descargar CV (PDF)
        </ActionLink>
      </section>}
      <section>
        <h3>Contacto directo</h3>
        {profile.contactAllowed ? (
          <div className="te-tag-row">
            <ActionLink variant="primary" to={`/organizaciones/${orgId}/contactos?perfil=${profile.id}`}>Contactar</ActionLink>
            <ActionLink to={`/organizaciones/${orgId}/evaluaciones?nueva=1&perfil=${profile.id}`}>Solicitar evaluación</ActionLink>
          </div>
        ) : <Notice>El profesional tiene el contacto pausado.</Notice>}
      </section>
    </div>
  );
}

export default function TalentRoute({ loaderData, actionData }: Route.ComponentProps) {
  const { organization, values, complete, partial, nextCursor, detail, unavailable, saved, criteria, searchError } = loaderData;
  const base = portfolioPath(organization.id);
  const location = useLocation();
  const url = new URL(location.pathname + location.search, "https://portafolios.invalid");
  const current = url.pathname + url.search;
  const close = updateQuery(url, "perfil", null);
  const enhanced = useEnhancedControls();
  const trigger = useRef<HTMLElement | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const displayedDetail = dismissed === current ? null : detail;

  function cards(entries: Talent[]) {
    return entries.map((talent) => {
      const { profile } = talent;
      const project = profile.projects[0];
      return <ProfileCard key={profile.id} name={profile.displayName}
        initials={profile.displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}
        role={profile.primaryRole} project={project?.name ?? profile.primaryRole}
        contribution={project?.contribution || (project ? "Proyecto compartido por el profesional." : "Consulta las habilidades y la disponibilidad en el perfil.")}
        skills={[...new Set((project?.technologies.length ? project.technologies : profile.skills).slice(0, 5))]}
        cover={<PortfolioCover profile={profile} />} saved={talent.saved}
        openAction={<ActionLink preventScrollReset to={updateQuery(url, "perfil", profile.id)}
          aria-label={`Ver perfil de ${profile.displayName}`} onClick={(event) => { trigger.current = event.currentTarget; setDismissed(null); }}>
          Ver perfil <Icon name="arrow" />
        </ActionLink>}
        saveAction={<SaveProfile talent={talent} action={current} />}
      />;
    });
  }

  return (
    <Workspace area="company" organization={organization}>
    <section className="talento-ui portfolio-app">
      <title>Portafolios | ElFrontend Talento</title>
      <PageTrail title={saved ? "Perfiles guardados" : "Portafolios"}
        parent={saved ? { label: "Portafolios", to: base } : undefined} />
      <div className="portfolio-top">
        <ActionLink to={saved ? base : `${base}?vista=guardados`}>
          <Icon name={saved ? "search" : "bookmark"} /> {saved ? "Explorar" : "Guardados"}
        </ActionLink>
      </div>
      <section className="portfolio-hero">
        <div className="hero-copy">
          <h1>{saved ? "Perfiles guardados." : "Conoce su trabajo."}</h1>
          <p>{saved ? "Vuelve a los profesionales que tu empresa guardó." : "Explora proyectos de profesionales en Cuba y contacta directamente a quienes encajen con tu equipo."}</p>
        </div>
        {!saved && <SearchForm key={JSON.stringify(values)} base={base} values={values} />}
      </section>
      <section className="gallery" aria-labelledby="portfolio-results">
        <div className="results-header">
          <div>
            <h2 id="portfolio-results">{saved ? "Tu selección" : "Explora los portafolios"}</h2>
            {!searchError && <p role="status">{complete.length + partial.length} en esta página</p>}
          </div>
        </div>
        {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
        {searchError && <Notice tone="error">{searchError}</Notice>}
        {unavailable && <Notice>El perfil seleccionado ya no está disponible.</Notice>}
        {!saved && Object.values(values).some(Boolean) &&
          <div className="te-tag-row applied-filters" role="group" aria-label="Filtros aplicados">
            {Object.entries(values).filter(([, value]) => value).map(([key, value]) => {
              const next = new URLSearchParams(url.searchParams);
              next.delete(key);
              next.delete("cursor");
              next.delete("perfil");
              return <Link className="te-button te-filter-chip" data-variant="secondary" key={key} to={`${base}${next.size ? `?${next}` : ""}`}
                aria-label={`Quitar filtro ${searchLabels[key]}`}>{searchLabels[key]} · {criterionValue(key, value)} <Icon name="close" /></Link>;
            })}
          </div>}
        {complete.length > 0 && <div className="gallery-grid">{cards(complete)}</div>}
        {partial.length > 0 && <section className="portfolio-partial">
          <h3>Coincidencias por confirmar</h3>
          <p>Estos perfiles tienen datos pendientes para uno o más filtros.</p>
          <div className="gallery-grid">{cards(partial)}</div>
        </section>}
        {!searchError && complete.length === 0 && partial.length === 0 && <EmptyState
          title={saved ? "Todavía no hay perfiles guardados" : "Sin perfiles en esta página"}
          description={saved ? "Guarda un perfil de Portafolios para revisarlo aquí." : "Prueba con otras palabras o quita un filtro."}
          action={<ActionLink to={base}>{saved ? "Explorar portafolios" : "Limpiar filtros"}</ActionLink>}
        />}
        {nextCursor && <ActionLink className="portfolio-next" to={updateQuery(new URL(close, url.origin), "cursor", nextCursor)}>Siguiente página <Icon name="arrow" /></ActionLink>}
        {url.searchParams.has("cursor") && <ActionLink className="portfolio-next" to={updateQuery(new URL(close, url.origin), "cursor", null)}>Primera página</ActionLink>}
      </section>
      {displayedDetail && (enhanced ? (
        <ProfileSheetRoute title={displayedDetail.profile.displayName} description={displayedDetail.profile.primaryRole}
          returnFocus={trigger} close={close} onDismiss={() => setDismissed(current)}>
          <ProfileDetails profile={displayedDetail.profile} criteria={criteria} orgId={organization.id} cvAvailable={displayedDetail.cvAvailable} />
        </ProfileSheetRoute>
      ) : (
        <section className="gallery employer-panel portfolio-detail-fallback">
          <h2>{displayedDetail.profile.displayName}</h2>
          <p>{displayedDetail.profile.primaryRole}</p>
          <ProfileDetails profile={displayedDetail.profile} criteria={criteria} orgId={organization.id} cvAvailable={displayedDetail.cvAvailable} />
          <ActionLink to={close}>Volver a la búsqueda</ActionLink>
        </section>
      ))}
    </section>
    </Workspace>
  );
}

function ProfileSheetRoute({ close, onDismiss, ...props }: Omit<React.ComponentProps<typeof Sheet>, "open" | "onOpenChange"> & {
  close: string;
  onDismiss: () => void;
}) {
  const navigate = useNavigate();
  return <Sheet {...props} open onOpenChange={(open) => {
    if (!open) { onDismiss(); void navigate(close, { replace: true, preventScrollReset: true }); }
  }} />;
}
