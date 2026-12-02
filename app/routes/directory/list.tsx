import { PageTrail } from "../../components/editorial/navigation";
import { data, Link } from "react-router";
import { DirectoryError, directoryFilterOptions, directoryFilters, listPublishedCompanies, type DirectoryFilters } from "../../../workers/modules/directory/directory";
import { Button, ButtonLink, Card, FormSelect } from "../../components/ui";
import { PageSeo } from "../../seo";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/list";
import { countryName, modalityLabels } from "./shared";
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
    <section className="shell directory">
      <PageSeo path={path} title="Empresas que contratan cubanos | Talento Cubano"
        description="Lista de empresas que contratan cubanos, con referencias de trabajo remoto desde Cuba o patrocinio de visa. Filtra por país, sector y modalidad."
        noindex={hasFilters || filters.limit !== undefined || Boolean(message)} />
      <PageTrail title="Directorio de empresas" />
      <header className="directory-heading">
        <div>
          <h1>Empresas que contratan cubanos</h1>
          <p>Consulta la lista de empresas con referencias de trabajo remoto desde Cuba o patrocinio de visa. En cada ficha encontrarás la modalidad y la fecha de revisión.</p>
        </div>
        <ButtonLink to="/aportar">Aportar una referencia</ButtonLink>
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
      {!message && items.length === 0 && (
        <section className="directory-empty">
          <h2>{hasFilters ? "Sin coincidencias" : "El directorio aún no tiene fichas publicadas"}</h2>
        </section>
      )}
      {items.length > 0 && (
        <ul className="directory-companies" aria-label="Empresas publicadas">
          {items.map((company) => (
            <Card as="li" key={company.id}>
              <h2><Link to={`/empresas/${company.slug}`}>{company.name}</Link></h2>
              <p>{countryName(company.countryCode)} · {company.sector}</p>
              <ul aria-label="Modalidades">
                {company.modalities.map(({ kind }) => <li key={kind}>{modalityLabels[kind]}</li>)}
              </ul>
            </Card>
          ))}
        </ul>
      )}
      {next && <ButtonLink to={next} rel="next">Ver más empresas</ButtonLink>}
    </section>
  );
}
