import { data, Link } from "react-router";
import { DirectoryError, directoryFilterOptions, directoryFilters, listPublishedCompanies, type DirectoryFilters } from "../../../workers/modules/directory/directory";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/list";
import { countryName, modalityLabels } from "./shared";
import "./directory.css";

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
  return (
    <section className="shell directory">
      <title>Directorio de empresas | ElFrontend Talento</title>
      <header className="directory-heading">
        <div>
          <h1>Directorio de empresas</h1>
          <p>Consulta empresas con referencias de trabajo remoto desde Cuba o patrocinio de visa.</p>
        </div>
        <Link className="directory-button directory-secondary" to="/aportar">Aportar una referencia</Link>
      </header>
      <search>
        <form key={JSON.stringify([filters.countryCode, filters.sector, filters.kind])} className="directory-filters" action="/empresas" method="get" aria-label="Filtros del directorio">
          <label>País de la empresa
            <select name="countryCode" defaultValue={filters.countryCode ?? ""}>
              <option value="">Todos los países</option>
              {countries.map((code) => <option key={code} value={code}>{countryName(code)}</option>)}
            </select>
          </label>
          <label>Sector
            <select name="sector" defaultValue={filters.sector ?? ""}>
              <option value="">Todos los sectores</option>
              {sectors.map((sector) => <option key={sector}>{sector}</option>)}
            </select>
          </label>
          <label>Modalidad
            <select name="kind" defaultValue={filters.kind ?? ""}>
              <option value="">Todas las modalidades</option>
              {Object.entries(modalityLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
            </select>
          </label>
          <div className="directory-actions">
            <button type="submit">Aplicar filtros</button>
            {hasFilters && <Link className="directory-button directory-secondary" to="/empresas">Quitar filtros</Link>}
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
            <li key={company.id}>
              <h2><Link to={`/empresas/${company.slug}`}>{company.name}</Link></h2>
              <p>{countryName(company.countryCode)} · {company.sector}</p>
              <ul aria-label="Modalidades">
                {company.modalities.map(({ kind }) => <li key={kind}>{modalityLabels[kind]}</li>)}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {next && <Link className="directory-button directory-secondary" to={next} rel="next">Ver más empresas</Link>}
    </section>
  );
}
