import { PageTrail } from "../../components/editorial/navigation";
import { data } from "react-router";
import { Card } from "../../components/ui/card";
import { readPublishedCompanyBySlug } from "../../../workers/modules/directory/directory";
import { companyPath, PageSeo } from "../../seo";
import { cloudflareContext } from "../../worker-context.server";
import type { Route } from "./+types/company";
import { countryName, directoryDate, modalityLabels } from "./shared";
import "./directory.css";

export const handle = { indexable: true };

export const headers = () => ({ "Cache-Control": "no-store" });

export async function loader({ context, params }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const company = await readPublishedCompanyBySlug(env, params.slug);
  if (!company) throw data(null, { status: 404 });
  return company;
}

export default function DirectoryCompany({ loaderData: company }: Route.ComponentProps) {
  const modalities = company.modalities.map(({ kind }) => kind === "remote_cuba"
    ? "trabajo remoto desde Cuba" : "patrocinio de visa").join(" y ");
  return (
    <article className="shell directory">
      <PageSeo path={companyPath(company.slug)} title={`${company.name} | Directorio de Talento Cubano`}
        description={`${company.name}, del sector ${company.sector} en ${countryName(company.countryCode)}. Consulta ${modalities ? `las referencias de ${modalities}` : "su ficha"} en Talento Cubano.`} />
      <PageTrail title={company.name} />
      <header className="directory-heading">
        <div>
          <h1>{company.name}</h1>
          <p>{countryName(company.countryCode)} · {company.sector}</p>
        </div>
        <div className="directory-actions">
          <a className="directory-button directory-secondary" href={company.siteUrl} rel="noreferrer">Sitio oficial</a>
          {company.careersUrl && <a className="directory-button" href={`/api/directory/${company.slug}/careers`} rel="noreferrer">Empleo oficial</a>}
        </div>
      </header>
      {company.modalities.map((modality) => (
        <Card className="directory-card" key={modality.kind}>
          <h2>{modalityLabels[modality.kind]}</h2>
          <p className="directory-basis">{modality.basis === "declared" ? "Disposición declarada" : "Antecedente de contratación"}</p>
          <dl className="directory-details">
            <div><dt>Fecha de revisión</dt><dd><time dateTime={modality.reviewedAt}>{directoryDate(modality.reviewedAt)}</time></dd></div>
            {modality.roles.length > 0 && <div><dt>Roles relacionados</dt><dd>{modality.roles.join(", ")}</dd></div>}
            {modality.destinationCountries.length > 0 && (
              <div><dt>Países de destino</dt><dd>{modality.destinationCountries.map(countryName).join(", ")}</dd></div>
            )}
          </dl>
          {modality.publicSummary && <p>{modality.publicSummary}</p>}
          {modality.sourceUrl && <p><a href={modality.sourceUrl} rel="noreferrer">Consultar la fuente</a></p>}
          {modality.activeVacancies.length > 0 && (
            <>
              <h3>Vacantes activas</h3>
              <ul>
                {modality.activeVacancies.map(({ title, url }, index) => <li key={`${url}-${index}`}><a href={url} rel="noreferrer">{title}</a></li>)}
              </ul>
            </>
          )}
        </Card>
      ))}
    </article>
  );
}
