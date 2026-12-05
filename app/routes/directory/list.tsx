import { PageTrail } from "../../components/editorial/navigation";
import { data, Link } from "react-router";
import { DirectoryError, directoryFilterOptions, directoryFilters, listPublishedCompanies, type DirectoryFilters } from "../../../workers/modules/directory/directory";
import { Button, ButtonLink, Card, FormSelect, Icon } from "../../components/ui";
import { companyPath, PageSeo } from "../../seo";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/list";
import { countryName, directoryDate, modalityLabels } from "./shared";
import "./directory.css";

export const handle = { indexable: true };

export const headers = () => ({ "Cache-Control": "no-store" });

export async function loader({ context, request }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const params = new URL(request.url).searchParams;
  const options = await directoryFilterOptions(env);
  try {
    const filters = directoryFilters(params);
    const result = await listPublishedCompanies(env, filters, new Date());
    const nextParams = new URLSearchParams(params);
    if (result.nextCursor) nextParams.set("cursor", result.nextCursor);
    return data({
      ...result, options, filters,
      next: result.nextCursor ? `/empresas?${nextParams}` : null,
      message: null,
    });
  } catch (error) {
    if (!(error instanceof DirectoryError)) throw error;
    return data({ items: [], options, filters: {} as DirectoryFilters, next: null, message: error.message }, { status: error.status });
  }
}

export default function DirectoryList({ loaderData }: Route.ComponentProps) {
  const { options, filters, items, next, message } = loaderData;
  const countries = [...new Set([...options.countries, ...(filters.countryCode ? [filters.countryCode] : [])])];
  const sectors = [...new Set([...options.sectors, ...(filters.sector ? [filters.sector] : [])])];
  const hasFilters = Boolean(filters.countryCode || filters.sector || filters.kind);
  const path = filters.cursor ? `/empresas?${new URLSearchParams({ cursor: filters.cursor })}` : "/empresas";
  return (
    <section className="shell directory public-list-page">
      <PageSeo path={path} title="Empresas que contratan cubanos | Talento Cubano"
        description="Lista de empresas que contratan cubanos, con referencias de trabajo remoto desde Cuba o patrocinio de visa. Filtra por país, sector y modalidad."
        noindex={hasFilters || filters.limit !== undefined || Boolean(message)} />
      <PageTrail title="Directorio de empresas" compact />
      <header className="directory-heading">
        <div>
          <h1>Empresas que contratan cubanos</h1>
          <p>Consulta la lista de empresas con referencias de trabajo remoto desde Cuba o patrocinio de visa. En cada ficha encontrarás la modalidad y la fecha de revisión.</p>
        </div>
        <ButtonLink variant="primary" to="/aportar">Aportar una referencia</ButtonLink>
      </header>
      <search>
        <form key={JSON.stringify([filters.countryCode, filters.sector, filters.kind])} className="directory-filters" action="/empresas" method="get" aria-label="Filtros del directorio">
          <FormSelect label="País de la empresa" name="countryCode" initialValue={filters.countryCode ?? ""}
            options={[{ value: "", label: "Todos los países" }, ...countries.map(code => ({ value: code, label: countryName(code) }))]} />
          <FormSelect label="Sector" name="sector" initialValue={filters.sector ?? ""}
            options={[{ value: "", label: "Todos los sectores" }, ...sectors.map(sector => ({ value: sector, label: sector }))]} />
          <FormSelect label="Modalidad" name="kind" initialValue={filters.kind ?? ""}
            options={[{ value: "", label: "Todas las modalidades" }, ...Object.entries(modalityLabels).map(([value, label]) => ({ value, label }))]} />
          <div className="directory-actions">
            <Button type="submit">Aplicar filtros</Button>
            {hasFilters && <ButtonLink to="/empresas">Quitar filtros</ButtonLink>}
          </div>
        </form>
      </search>
      {message && <p className="directory-alert" role="alert">{message}</p>}
      {!message && (
        <section className="directory-results" aria-labelledby="directory-results-title">
          <header>
            <h2 id="directory-results-title">Referencias verificadas</h2>
            {items.length > 0 && <span>{items.length === 1 ? "1 empresa" : `${items.length} empresas`}{(filters.cursor || next) && " en esta página"}</span>}
          </header>
          {items.length === 0 ? (
            <p className="directory-empty">{hasFilters ? "Sin coincidencias" : filters.cursor
              ? "Ya viste todas las fichas disponibles" : "El directorio aún no tiene fichas publicadas"}</p>
          ) : (
            <ul className="directory-companies" aria-label="Empresas publicadas">
              {items.map((company) => {
                const reviewedAt = company.modalities.map((modality) => modality.reviewedAt).sort().at(-1);
                const titleId = `company-${company.slug}`;
                return (
                  <Card as="li" key={company.id}>
                    <Link to={companyPath(company.slug)} aria-labelledby={titleId}>
                      <span className="directory-company-mark" aria-hidden="true">{Array.from(company.name.trim())[0]?.toLocaleUpperCase("es")}</span>
                      <div className="directory-company-copy">
                        <h3 id={titleId}>{company.name}</h3>
                        <p>{countryName(company.countryCode)} · {company.sector}</p>
                        {reviewedAt && <p className="directory-company-review">
                          Última revisión <time dateTime={reviewedAt}>{directoryDate(reviewedAt)}</time>
                        </p>}
                        <ul aria-label="Modalidades">
                          {company.modalities.map(({ kind }) => <li key={kind}>{modalityLabels[kind]}</li>)}
                        </ul>
                      </div>
                      <Icon name="arrow" />
                    </Link>
                  </Card>
                );
              })}
            </ul>
          )}
          {next && <ButtonLink to={next} rel="next">Ver más empresas</ButtonLink>}
        </section>
      )}
      <aside className="directory-contribution-prompt">
        <div>
          <h2>¿Conoces otra empresa que contrate talento cubano?</h2>
          <p>Comparte una referencia de trabajo remoto o reubicación para ampliar el directorio.</p>
        </div>
        <ButtonLink to="/aportar">Aportar una referencia</ButtonLink>
      </aside>
    </section>
  );
}
