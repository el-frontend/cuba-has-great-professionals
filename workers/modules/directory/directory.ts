export const modalityKinds = ["remote_cuba", "visa_sponsorship"] as const;
export type ModalityKind = (typeof modalityKinds)[number];

export type PublishedModality = {
  kind: ModalityKind;
  basis: "declared" | "prior_hire";
  sourceUrl: string | null;
  publicSummary: string | null;
  reviewedAt: string;
  roles: string[];
  destinationCountries: string[];
  activeVacancies: { title: string; url: string }[];
};

export type PublishedCompany = {
  id: string;
  slug: string;
  name: string;
  countryCode: string;
  sector: string;
  siteUrl: string;
  careersUrl: string | null;
  modalities: PublishedModality[];
};

export type DirectoryFilters = {
  countryCode?: string;
  sector?: string;
  kind?: ModalityKind;
  cursor?: string;
  limit?: number;
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isDirectorySlug = (value: string) => value.length <= 100 && slugPattern.test(value);
export const isModalityKind = (value: unknown): value is ModalityKind =>
  modalityKinds.some((kind) => kind === value);

export class DirectoryError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 429, readonly code: string, message: string) {
    super(message);
  }
}

export function directoryFilters(params: URLSearchParams): DirectoryFilters {
  const countryCode = params.get("countryCode")?.trim().toUpperCase() || undefined;
  const sector = params.get("sector")?.trim() || undefined;
  const kind = params.get("kind") || undefined;
  const cursor = params.get("cursor") || undefined;
  const limit = params.has("limit") ? Number(params.get("limit")) : undefined;
  if ((countryCode && !/^[A-Z]{2}$/.test(countryCode)) || (sector && sector.length > 100) ||
    (kind && !isModalityKind(kind)) || (cursor && !isDirectorySlug(cursor)) ||
    (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50))) {
    throw new DirectoryError(400, "invalid_input", "Revisa los filtros del directorio.");
  }
  return { countryCode, sector, kind: isModalityKind(kind) ? kind : undefined, cursor, limit };
}

type PublicRow = {
  id: string; slug: string; name: string; country_code: string; sector: string;
  site_url: string; careers_url: string | null;
  kind: ModalityKind | null; basis: PublishedModality["basis"] | null;
  source_url: string | null; public_summary: string | null; reviewed_at: string | null;
  roles_json: string | null; destination_countries_json: string | null;
  vacancy_title: string | null; vacancy_url: string | null;
};

const publicRows = `
  SELECT s.id, s.slug, s.name, s.country_code, s.sector, s.site_url, s.careers_url,
    m.kind, m.basis, CASE WHEN m.source_public = 1 THEN m.source_url END AS source_url,
    CASE WHEN m.source_public = 0 THEN m.public_summary END AS public_summary,
    m.reviewed_at, m.roles_json, m.destination_countries_json,
    v.title AS vacancy_title, v.url AS vacancy_url
  FROM selected s
  LEFT JOIN directory_modality m ON m.company_id = s.id AND m.revision = s.revision
  LEFT JOIN directory_vacancy v ON v.company_id = m.company_id AND v.revision = m.revision AND v.kind = m.kind
    AND julianday(v.reviewed_at) <= julianday(?1)
    AND julianday(v.reviewed_at) + 30 > julianday(?1)
    AND (v.expires_at IS NULL OR julianday(v.expires_at) > julianday(?1))
  ORDER BY s.slug, m.kind, v.position
`;

function projectCompanies(rows: PublicRow[]): PublishedCompany[] {
  const companies = new Map<string, PublishedCompany>();
  for (const row of rows) {
    let company = companies.get(row.id);
    if (!company) {
      company = {
        id: row.id, slug: row.slug, name: row.name, countryCode: row.country_code,
        sector: row.sector, siteUrl: row.site_url, careersUrl: row.careers_url, modalities: [],
      };
      companies.set(row.id, company);
    }
    if (!row.kind || !row.basis || !row.reviewed_at) continue;
    let modality = company.modalities.find(({ kind }) => kind === row.kind);
    if (!modality) {
      modality = {
        kind: row.kind, basis: row.basis, sourceUrl: row.source_url, publicSummary: row.public_summary, reviewedAt: row.reviewed_at,
        roles: JSON.parse(row.roles_json ?? "[]"), destinationCountries: JSON.parse(row.destination_countries_json ?? "[]"),
        activeVacancies: [],
      };
      company.modalities.push(modality);
    }
    if (row.vacancy_title && row.vacancy_url) modality.activeVacancies.push({ title: row.vacancy_title, url: row.vacancy_url });
  }
  return [...companies.values()];
}

const columns = "c.id, c.slug, r.revision, r.name, r.country_code, r.sector, r.site_url, r.careers_url";
const publishedRevisions = `
  FROM directory_company c JOIN directory_revision r
    ON r.company_id = c.id AND r.revision = c.published_revision
  WHERE c.status = 'published'
`;

export async function listPublishedCompanySlugs(env: Env, limit: number) {
  const { results } = await env.DB.prepare(`SELECT c.slug ${publishedRevisions} ORDER BY c.slug LIMIT ?`)
    .bind(limit).all<{ slug: string }>();
  return results.map(({ slug }) => slug);
}

export async function listPublishedCompanies(
  env: Env, filters: DirectoryFilters, now: Date,
): Promise<{ items: PublishedCompany[]; nextCursor: string | null }> {
  const limit = Math.max(1, Math.min(50, Math.trunc(filters.limit ?? 20) || 20));
  const { results } = await env.DB.prepare(`
    WITH selected AS (
      SELECT ${columns} ${publishedRevisions}
      AND (?2 IS NULL OR r.country_code = ?2)
      AND (?3 IS NULL OR r.sector = ?3 COLLATE NOCASE)
      AND (?4 IS NULL OR EXISTS (
        SELECT 1 FROM directory_modality m WHERE m.company_id = c.id AND m.revision = r.revision AND m.kind = ?4
      ))
      AND c.slug > ?5 ORDER BY c.slug LIMIT ?6
    )
    ${publicRows}
  `).bind(
    now.toISOString(), filters.countryCode?.toUpperCase() ?? null, filters.sector ?? null,
    filters.kind ?? null, filters.cursor ?? "", limit + 1,
  ).all<PublicRow>();
  const companies = projectCompanies(results);
  const items = companies.slice(0, limit);
  return { items, nextCursor: companies.length > limit ? items.at(-1)!.slug : null };
}

async function readCompany(env: Env, now: Date, lookup: { id: string } | { slug: string } | { id: string; revision: number }) {
  const revision = "revision" in lookup;
  const field = "id" in lookup ? "id" : "slug";
  const source = revision ? "FROM directory_company c JOIN directory_revision r ON r.company_id = c.id WHERE r.revision = ?3" : publishedRevisions;
  const params = [now.toISOString(), "id" in lookup ? lookup.id : lookup.slug];
  const { results } = await env.DB.prepare(`
    WITH selected AS (SELECT ${columns} ${source} AND c.${field} = ?2)
    ${publicRows}
  `).bind(...params, ...(revision ? [lookup.revision] : [])).all<PublicRow>();
  return projectCompanies(results)[0] ?? null;
}

export function readPublishedCompany(env: Env, directoryId: string): Promise<PublishedCompany | null> {
  return readCompany(env, new Date(), { id: directoryId });
}

export function readPublishedCompanyBySlug(env: Env, slug: string, now = new Date()): Promise<PublishedCompany | null> {
  return readCompany(env, now, { slug });
}

export function projectDirectoryRevision(env: Env, id: string, revision: number, now: Date) {
  return readCompany(env, now, { id, revision });
}

export async function directoryFilterOptions(env: Env) {
  const { results } = await env.DB.prepare(`
    SELECT DISTINCT r.country_code AS countryCode, r.sector ${publishedRevisions}
    ORDER BY countryCode, sector
  `).all<{ countryCode: string; sector: string }>();
  return {
    countries: [...new Set(results.map((row) => row.countryCode))],
    sectors: [...new Set(results.map((row) => row.sector))].sort((left, right) => left.localeCompare(right, "es")),
  };
}

export async function countCareersClick(env: Env, companyId: string, now: Date) {
  await env.DB.prepare(`
    INSERT INTO directory_careers_click (company_id, day, count) VALUES (?, ?, 1)
    ON CONFLICT (company_id, day) DO UPDATE SET count = count + 1
  `).bind(companyId, now.toISOString().slice(0, 10)).run();
}
