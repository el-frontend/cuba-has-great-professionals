import { isOperator, type Actor } from "../../auth/actor.ts";
import { auditStatement } from "../../operations/audit.ts";
import { DirectoryError, isDirectorySlug, isModalityKind, projectDirectoryRevision, type ModalityKind, type PublishedCompany } from "./directory.ts";

export type ContributionInput = {
  submissionId: string;
  companyName: string;
  kind: ModalityKind;
  sourceUrl?: string;
  explanation?: string;
  followUpEmail?: string;
};

const invalid = (message: string) => new DirectoryError(400, "invalid_input", message);
const missing = () => new DirectoryError(404, "not_found", "No encontramos este registro.");
const stale = () => new DirectoryError(409, "conflict", "El registro cambió. Carga la versión actual para continuar.");
const hour = 3_600_000;
const day = 24 * hour;

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

function optionalText(input: unknown, max: number, label: string) {
  if (input === undefined || input === null || input === "") return null;
  if (typeof input !== "string" || input.trim().length > max) throw invalid(`Revisa el campo ${label}.`);
  return input.trim() || null;
}

function requiredText(input: unknown, max: number, label: string) {
  const text = optionalText(input, max, label);
  if (!text) throw invalid(`Completa el campo ${label}.`);
  return text;
}

function httpUrl(input: unknown, label: string) {
  const value = optionalText(input, 2048, label);
  if (!value) return null;
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // El mismo mensaje cubre un enlace incompleto y un protocolo incompatible.
  }
  throw invalid(`Escribe un enlace HTTP o HTTPS en ${label}.`);
}

const domain = (url: string) => new URL(url).hostname.replace(/^www\./i, "").replace(/\.$/, "");

function country(input: unknown) {
  const code = requiredText(input, 2, "país").toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) throw invalid("Usa el código de país de dos letras.");
  return code;
}

function normalizedDate(input: unknown) {
  const value = optionalText(input, 24, "fecha");
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw invalid("Usa una fecha válida.");
  const iso = parsed.toISOString();
  if (value !== iso && value !== iso.slice(0, 10) && value !== iso.replace(".000Z", "Z")) {
    throw invalid("Usa una fecha válida.");
  }
  return iso;
}

function itemList<T>(value: unknown, max: number, parse: (item: unknown) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw invalid("Revisa la cantidad de elementos.");
  return value.map(parse);
}

function parseVacancy(input: unknown) {
  const item = asRecord(input);
  const title = requiredText(item.title, 120, "puesto");
  const url = httpUrl(item.url, "enlace de la vacante");
  const reviewedAt = normalizedDate(item.reviewedAt);
  if (!url || !reviewedAt) throw invalid("Cada vacante requiere un enlace y su fecha de revisión.");
  return { title, url, reviewedAt, expiresAt: normalizedDate(item.expiresAt) };
}

function parseModality(input: unknown) {
  const item = asRecord(input);
  const { kind, basis } = item;
  if (!isModalityKind(kind) || (basis !== "declared" && basis !== "prior_hire")) {
    throw invalid("Selecciona la modalidad y el tipo de evidencia.");
  }
  return {
    kind, basis,
    sourceUrl: httpUrl(item.sourceUrl, "fuente"),
    sourcePublic: item.sourcePublic === true,
    publicSummary: optionalText(item.publicSummary, 1000, "resumen de la fuente confidencial"),
    reviewedAt: normalizedDate(item.reviewedAt),
    roles: [...new Set(itemList(item.roles, 15, (role) => requiredText(role, 80, "rol")))],
    destinationCountries: [...new Set(itemList(item.destinationCountries, 20, country))],
    vacancies: itemList(item.vacancies, 10, parseVacancy),
  };
}

function parseCompanyDraft(input: unknown) {
  const item = asRecord(input);
  const name = requiredText(item.name, 120, "empresa");
  const siteUrl = httpUrl(item.siteUrl, "sitio oficial");
  if (!siteUrl) throw invalid("Escribe el enlace del sitio oficial.");
  const modalities = itemList(item.modalities, 2, parseModality);
  if (new Set(modalities.map(({ kind }) => kind)).size !== modalities.length) throw invalid("Revisa las modalidades duplicadas.");
  return {
    name, siteUrl, countryCode: country(item.countryCode),
    sector: requiredText(item.sector, 100, "sector"),
    careersUrl: httpUrl(item.careersUrl, "empleo oficial"),
    note: optionalText(item.note, 2000, "nota interna"),
    modalities,
  };
}

type CompanyDraft = ReturnType<typeof parseCompanyDraft>;
type CompanyStatus = "draft" | "published" | "archived";
type CompanyExpectation = { revision: number; status: CompanyStatus; statusVersion: number };
type CompanyIdentity = CompanyExpectation & { id: string; slug: string; publishedRevision: number | null };

export function companyExpectation(revision: unknown, status: unknown, statusVersion: unknown): CompanyExpectation {
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
    typeof statusVersion !== "number" || !Number.isSafeInteger(statusVersion) || statusVersion < 0 ||
    (status !== "draft" && status !== "published" && status !== "archived")) {
    throw invalid("Indica el estado y la revisión que viste en la ficha.");
  }
  return { revision, status, statusVersion };
}

export async function requireDirectoryOperator(env: Env, actor: Actor) {
  if (!await isOperator(env, actor)) throw new DirectoryError(403, "forbidden", "Necesitas permiso de operador para continuar.");
}

function readCompanyIdentity(env: Env, id: string) {
  return env.DB.prepare(`SELECT id, slug, status, current_revision AS revision, status_version AS statusVersion, published_revision AS publishedRevision
    FROM directory_company WHERE id = ?`).bind(id).first<CompanyIdentity>();
}

function revisionStatements(
  env: Env, draft: CompanyDraft, companyId: string, revision: number, at: string,
) {
  return [
    env.DB.prepare(`
      INSERT INTO directory_revision (company_id, revision, name, country_code, sector, site_url, site_domain, careers_url, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(companyId, revision, draft.name, draft.countryCode, draft.sector, draft.siteUrl, domain(draft.siteUrl), draft.careersUrl, draft.note, at),
    ...draft.modalities.flatMap((modality) => [
      env.DB.prepare(`
        INSERT INTO directory_modality (company_id, revision, kind, basis, source_url, source_public,
          public_summary, reviewed_at, roles_json, destination_countries_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(companyId, revision, modality.kind, modality.basis, modality.sourceUrl, Number(modality.sourcePublic),
        modality.publicSummary, modality.reviewedAt, JSON.stringify(modality.roles), JSON.stringify(modality.destinationCountries)),
      ...modality.vacancies.map((vacancy, index) => env.DB.prepare(`
        INSERT INTO directory_vacancy (company_id, revision, kind, position, title, url, reviewed_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(companyId, revision, modality.kind, index, vacancy.title, vacancy.url, vacancy.reviewedAt, vacancy.expiresAt)),
    ]),
  ];
}

export async function createDirectoryCompany(env: Env, actor: Actor, input: unknown, now: Date) {
  await requireDirectoryOperator(env, actor);
  const draft = parseCompanyDraft(input);
  const id = crypto.randomUUID();
  const nameSlug = draft.name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80).replace(/^-|-$/g, "");
  const slug = optionalText(asRecord(input).slug, 100, "identificador público") || `${nameSlug || "empresa"}-${id.slice(0, 8)}`;
  if (!isDirectorySlug(slug)) throw invalid("Usa letras minúsculas, números y guiones en el identificador público.");
  const at = now.toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO directory_company (id, slug, status, current_revision, created_at, updated_at)
        VALUES (?, ?, 'draft', 1, ?, ?)`).bind(id, slug, at, at),
      ...revisionStatements(env, draft, id, 1, at),
      auditStatement(env.DB, { actorId: actor.userId, action: "directory.company.created", entityType: "directory_company", entityId: id, at }),
    ]);
  } catch (error) {
    if (await env.DB.prepare("SELECT 1 FROM directory_company WHERE slug = ?").bind(slug).first()) {
      throw new DirectoryError(409, "conflict", "Ya existe una ficha con ese identificador público.");
    }
    throw error;
  }
  return { id, slug, revision: 1, status: "draft" as const, statusVersion: 0 };
}

export async function saveDirectoryCompany(env: Env, actor: Actor, id: string, revision: number, input: unknown, now: Date) {
  await requireDirectoryOperator(env, actor);
  const draft = parseCompanyDraft(input);
  const identity = await readCompanyIdentity(env, id);
  if (!identity) throw missing();
  if (identity.revision !== revision) throw stale();
  const next = revision + 1;
  const at = now.toISOString();
  try {
    // La clave única de la nueva revisión arbitra dos guardados simultáneos.
    await env.DB.batch([
      ...revisionStatements(env, draft, id, next, at),
      env.DB.prepare(`INSERT INTO directory_reference_approval(id, company_id, revision, kind, contribution_id, reviewed_by, approved_at)
        SELECT lower(hex(randomblob(16))), n.company_id, n.revision, n.kind, a.contribution_id, a.reviewed_by, a.approved_at
        FROM directory_reference_approval a
        JOIN directory_modality old ON old.company_id=a.company_id AND old.revision=a.revision AND old.kind=a.kind
        JOIN directory_modality n ON n.company_id=old.company_id AND n.revision=? AND n.kind=old.kind
        WHERE a.company_id=? AND a.revision=? AND old.basis=n.basis AND old.source_url IS n.source_url
          AND old.source_public=n.source_public AND old.public_summary IS n.public_summary AND old.reviewed_at IS n.reviewed_at
          AND old.roles_json=n.roles_json AND old.destination_countries_json=n.destination_countries_json`).bind(next, id, revision),
      env.DB.prepare("UPDATE directory_company SET current_revision = ?, updated_at = ? WHERE id = ?")
        .bind(next, at, id),
      auditStatement(env.DB, { actorId: actor.userId, action: "directory.company.edited", entityType: "directory_company", entityId: id, at }),
    ]);
  } catch (error) {
    if ((await readCompanyIdentity(env, id))?.revision !== revision) throw stale();
    throw error;
  }
  return { ...identity, revision: next };
}

type ModalityRow = {
  kind: ModalityKind; basis: CompanyDraft["modalities"][number]["basis"]; sourceUrl: string | null;
  sourcePublic: number; publicSummary: string | null; reviewedAt: string | null;
  roles: string; destinationCountries: string;
  approved: number;
};

function reviewedModalities(env: Env, id: string, revision: number) {
  return env.DB.prepare(`
    SELECT kind, basis, source_url AS sourceUrl, source_public AS sourcePublic, public_summary AS publicSummary,
      reviewed_at AS reviewedAt, roles_json AS roles, destination_countries_json AS destinationCountries,
      EXISTS(SELECT 1 FROM directory_reference_approval a
        WHERE a.company_id=m.company_id AND a.revision=m.revision AND a.kind=m.kind) AS approved
    FROM directory_modality m WHERE company_id = ? AND revision = ? ORDER BY kind
  `).bind(id, revision).all<ModalityRow>();
}

function guardedAudit(env: Env, actor: Actor, action: string, entity: string, id: string, at: string, auditId = crypto.randomUUID()) {
  return env.DB.prepare(`
    INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
    SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1
  `).bind(auditId, actor.userId, action, entity, id, at);
}

function verifyModality(row: ModalityRow, at: string) {
  if (!row.reviewedAt || row.reviewedAt > at || !row.sourceUrl || (!row.sourcePublic && !row.publicSummary))
    throw invalid("Revisa una fuente y su fecha para cada modalidad. Si es confidencial, aprueba un resumen público.");
  if (row.kind === "visa_sponsorship" && !JSON.parse(row.destinationCountries).length)
    throw invalid("Indica al menos un país de destino para el patrocinio de visa.");
}

export async function approveDirectoryModality(env: Env, actor: Actor, id: string, revision: number, kind: unknown, now: Date) {
  await requireDirectoryOperator(env, actor);
  if (!isModalityKind(kind)) throw invalid("Selecciona una modalidad guardada.");
  const identity = await readCompanyIdentity(env, id);
  if (!identity) throw missing();
  if (identity.revision !== revision) throw stale();
  const { results } = await reviewedModalities(env, id, revision);
  const row = results.find(modality => modality.kind === kind);
  if (!row) throw invalid("Guarda la modalidad en el borrador antes de aprobar su fuente.");
  const at = now.toISOString();
  verifyModality(row, at);
  const approvalId = crypto.randomUUID();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO directory_reference_approval(id, company_id, revision, kind, reviewed_by, approved_at)
      SELECT ?,id,current_revision,?,?,? FROM directory_company c WHERE id=? AND current_revision=?
        AND NOT EXISTS(SELECT 1 FROM directory_reference_approval WHERE company_id=c.id AND revision=c.current_revision AND kind=?)`)
      .bind(approvalId, kind, actor.userId, at, id, revision, kind),
    guardedAudit(env, actor, "directory.reference.approved", "directory_reference_approval", approvalId, at),
  ]);
  if (!inserted.meta.changes && (await readCompanyIdentity(env, id))?.revision !== revision) throw stale();
}

export async function setDirectoryCompanyStatus(
  env: Env, actor: Actor, id: string, expected: CompanyExpectation, status: "published" | "archived", now: Date,
  archiveReason?: unknown,
) {
  await requireDirectoryOperator(env, actor);
  const identity = await readCompanyIdentity(env, id);
  if (!identity) throw missing();
  const { revision } = expected;
  if (identity.revision !== revision || identity.status !== expected.status || identity.statusVersion !== expected.statusVersion) {
    throw stale();
  }
  const at = now.toISOString();
  let company: PublishedCompany | null = null;
  const reason = status === "archived" ? requiredText(archiveReason, 2000, "motivo del retiro") : null;
  if (status === "published") {
    const { results } = await reviewedModalities(env, id, revision);
    if (!results.length) throw invalid("Guarda al menos una modalidad antes de publicar.");
    for (const modality of results) verifyModality(modality, at);
    if (results.some(modality => !modality.approved))
      throw invalid("Aprueba la evidencia de cada modalidad antes de publicar.");
    company = await projectDirectoryRevision(env, id, revision, now);
    if (!company) throw missing();
  }
  const auditId = crypto.randomUUID();
  const [updated] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE directory_company SET status = ?1, updated_at = ?2, status_version = status_version + 1,
        published_revision = CASE WHEN ?1 = 'published' THEN ?3 ELSE published_revision END
      WHERE id = ?4 AND current_revision = ?3 AND status = ?5 AND status_version = ?6
        AND (status <> ?1 OR (?1 = 'published' AND published_revision IS NOT ?3))
    `).bind(status, at, revision, id, expected.status, expected.statusVersion),
    guardedAudit(env, actor, `directory.company.${status}`, "directory_company", id, at, auditId),
    env.DB.prepare(`
      INSERT INTO directory_publication (audit_id, company_id, revision, status, reason)
      SELECT ?, ?, ?, ?, ? WHERE changes() = 1
    `).bind(auditId, id, revision, status, reason),
  ]);
  if (!updated.meta.changes) throw stale();
  return company;
}

export async function publishDirectoryCompany(
  env: Env, actor: Actor, companyId: string, revision: number, now: Date,
): Promise<PublishedCompany> {
  await requireDirectoryOperator(env, actor);
  const identity = await readCompanyIdentity(env, companyId);
  if (!identity) throw missing();
  if (identity.status === "archived") throw stale();
  const company = await setDirectoryCompanyStatus(env, actor, companyId, { ...identity, revision }, "published", now);
  if (!company) throw missing();
  return company;
}

async function contributionRateKey(env: Env, headers: Headers) {
  const ip = headers.get("CF-Connecting-IP") || "local";
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(env.BETTER_AUTH_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, bytes.encode(`directory-contribution:${ip}`));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function contributionInput(input: unknown): ContributionInput {
  const item = asRecord(input);
  const submissionId = requiredText(item.submissionId, 36, "envío").toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(submissionId)) {
    throw invalid("Vuelve a cargar el formulario para preparar el envío.");
  }
  const companyName = requiredText(item.companyName, 120, "empresa");
  const { kind } = item;
  if (!isModalityKind(kind)) throw invalid("Selecciona la modalidad.");
  const sourceUrl = httpUrl(item.sourceUrl, "referencia");
  const explanation = optionalText(item.explanation, 1500, "explicación");
  if (!sourceUrl && !explanation) throw invalid("Añade una referencia o explica de dónde viene la información.");
  const followUpEmail = optionalText(item.followUpEmail, 254, "correo de seguimiento");
  if (followUpEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(followUpEmail)) throw invalid("Revisa el correo de seguimiento.");
  return {
    submissionId, companyName, kind, sourceUrl: sourceUrl ?? undefined,
    explanation: explanation ?? undefined, followUpEmail: followUpEmail ?? undefined,
  };
}

export function submitContribution(env: Env, input: ContributionInput): Promise<{ id: string }> {
  return insertContribution(env, contributionInput(input), null);
}

export async function submitAnonymousContribution(env: Env, input: unknown, headers: Headers) {
  const validated = contributionInput(input);
  return insertContribution(env, validated, await contributionRateKey(env, headers));
}

async function insertContribution(env: Env, validated: ContributionInput, rateKey: string | null): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  const now = new Date();
  await env.DB.prepare(`
    INSERT INTO directory_contribution
      (id, submission_id, company_name, kind, source_url, source_domain, explanation, follow_up_email, rate_key, created_at)
    SELECT ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?1, ?10
    WHERE ?1 IS NULL OR (
      SELECT COUNT(*) FROM directory_contribution WHERE rate_key = ?1 AND created_at > ?11
    ) < 10
    ON CONFLICT(submission_id) DO NOTHING
  `).bind(
    rateKey, id, validated.submissionId, validated.companyName, validated.kind,
    validated.sourceUrl ?? null, validated.sourceUrl ? domain(validated.sourceUrl) : null,
    validated.explanation ?? null, validated.followUpEmail ?? null, now.toISOString(),
    new Date(now.getTime() - hour).toISOString(),
  ).run();
  const existing = await env.DB.prepare(`
    SELECT id, company_name AS companyName, kind, source_url AS sourceUrl, explanation
    FROM directory_contribution WHERE submission_id = ?
  `).bind(validated.submissionId).first<{
    id: string; companyName: string; kind: ModalityKind; sourceUrl: string | null; explanation: string | null;
  }>();
  if (existing) {
    if (existing.companyName !== validated.companyName || existing.kind !== validated.kind ||
      existing.sourceUrl !== (validated.sourceUrl ?? null) || existing.explanation !== (validated.explanation ?? null)) {
      throw new DirectoryError(409, "submission_conflict", "Ya recibimos un aporte con esos datos de envío. Prepara un aporte nuevo para enviar los cambios.");
    }
    return { id: existing.id };
  }
  throw new DirectoryError(429, "rate_limited", "Has enviado varios aportes. Espera una hora antes de añadir otro.");
}

export async function resolveContribution(env: Env, actor: Actor, id: string, input: unknown, now: Date) {
  await requireDirectoryOperator(env, actor);
  const resolution = asRecord(input);
  const { action } = resolution;
  if (action !== "accept" && action !== "group" && action !== "discard") throw invalid("Selecciona una decisión para el aporte.");
  const note = action === "discard"
    ? requiredText(resolution.note, 2000, "motivo del descarte")
    : optionalText(resolution.note, 2000, "nota de revisión");
  const companyId = action === "accept" ? requiredText(resolution.companyId, 80, "ficha") : null;
  const groupedIntoId = action === "group" ? requiredText(resolution.groupedIntoId, 80, "aporte principal") : null;
  const status = { accept: "accepted", group: "grouped", discard: "discarded" }[action];
  const at = now.toISOString();
  if (groupedIntoId === id) throw invalid("Elige otro aporte para agruparlos.");
  let approvedRevision: number | null = null;
  const approvalId = crypto.randomUUID();
  if (companyId) {
    const revision = resolution.revision;
    if (resolution.verified !== true || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1)
      throw invalid("Selecciona la revisión guardada y confirma que comprobaste su evidencia.");
    const company = await readCompanyIdentity(env, companyId);
    if (!company || company.revision !== revision || company.publishedRevision === revision || company.status === "archived")
      throw stale();
    const kind = await env.DB.prepare("SELECT kind FROM directory_contribution WHERE id=?").bind(id).first<ModalityKind>("kind");
    if (!kind) throw missing();
    const { results } = await reviewedModalities(env, companyId, revision);
    const row = results.find(modality => modality.kind === kind);
    if (!row) throw invalid("Incluye la modalidad del aporte en el borrador de la ficha.");
    verifyModality(row, at);
    approvedRevision = revision;
  }
  const [result] = await env.DB.batch([
    env.DB.prepare(`
      UPDATE directory_contribution SET status = ?1, company_id = ?2, grouped_into_id = ?3, resolution_note = ?4, closed_at = ?5
      WHERE id = ?6 AND status = 'pending'
        AND (?2 IS NULL OR EXISTS (SELECT 1 FROM directory_company WHERE id = ?2
          AND current_revision=?7 AND published_revision IS NOT ?7 AND status<>'archived'))
        AND (?3 IS NULL OR EXISTS (
          SELECT 1 FROM directory_contribution WHERE id = ?3 AND status IN ('pending', 'accepted')
        ))
    `).bind(status, companyId, groupedIntoId, note, at, id, approvedRevision),
    guardedAudit(env, actor, `directory.contribution.${status}`, "directory_contribution", id, at),
    ...(companyId ? [
      env.DB.prepare(`INSERT INTO directory_reference_approval(id, company_id, revision, kind, contribution_id, reviewed_by, approved_at)
        SELECT ?,company_id,?,kind,id,?,? FROM directory_contribution WHERE id=? AND changes()=1`)
        .bind(approvalId, approvedRevision, actor.userId, at, id),
      guardedAudit(env, actor, "directory.reference.approved", "directory_reference_approval", approvalId, at),
    ] : []),
  ]);
  if (!result.meta.changes) {
    const current = await env.DB.prepare("SELECT status FROM directory_contribution WHERE id = ?").bind(id).first("status");
    if (!current) throw missing();
    if (current !== "pending" || companyId) throw stale();
    throw invalid("Selecciona una ficha o un aporte principal que siga disponible.");
  }
  return { id, status };
}

export async function purgeClosedContributionContacts(env: Env, now: Date): Promise<number> {
  const [contacts] = await env.DB.batch([
    env.DB.prepare("UPDATE directory_contribution SET follow_up_email = NULL WHERE follow_up_email IS NOT NULL AND closed_at <= ?")
      .bind(new Date(now.getTime() - 30 * day).toISOString()),
    env.DB.prepare("UPDATE directory_contribution SET rate_key = NULL WHERE rate_key IS NOT NULL AND created_at <= ?")
      .bind(new Date(now.getTime() - hour).toISOString()),
  ]);
  return contacts.meta.changes;
}

type ReviewFilters = {
  cursor?: string; groupFor?: string; candidateQuery?: string;
  status?: string; kind?: string; search?: string;
};
const reviewPageSize = 25;

export function directoryReviewFilters(params: URLSearchParams): ReviewFilters {
  return {
    cursor: params.get("cursor") || undefined,
    groupFor: params.get("aporte") || undefined,
    candidateQuery: params.get("buscar") || undefined,
    status: params.get("estado") || undefined,
    kind: params.get("modalidad") || undefined,
    search: params.get("empresa") || undefined,
  };
}

function reviewCursor(cursor: string | undefined): [number | null, string | null, string | null] {
  if (!cursor) return [null, null, null];
  try {
    if (cursor.length <= 160) {
      const value = JSON.parse(cursor);
      if (Array.isArray(value) && value.length === 3 && (value[0] === 0 || value[0] === 1) &&
        typeof value[1] === "string" && value[1].length <= 24 && typeof value[2] === "string" && value[2].length <= 80) {
        return [value[0], value[1], value[2]];
      }
    }
  } catch {
    // Los cursores incompletos y mal formados reciben el mismo error.
  }
  throw invalid("Vuelve a la primera página de aportes.");
}

type ReviewCompany = CompanyIdentity & { name: string; siteDomain: string; reviewedAt: string | null };
type ReviewContribution = {
  id: string; companyName: string; kind: ModalityKind; sourceUrl: string | null; sourceDomain: string | null;
  explanation: string | null; followUpEmail: string | null; status: string; createdAt: string; closedAt: string | null;
  companyId: string | null; groupedIntoId: string | null; groupedIntoName: string | null; note: string | null;
  operatorName: string | null; approvedRevision: number | null;
};

const reviewContributionColumns = `
  SELECT c.id, c.company_name AS companyName, c.kind, c.source_url AS sourceUrl, c.source_domain AS sourceDomain,
    c.explanation, CASE WHEN c.closed_at IS NULL OR c.closed_at > ?1 THEN c.follow_up_email END AS followUpEmail,
    c.status, c.created_at AS createdAt, c.closed_at AS closedAt,
    c.company_id AS companyId, c.grouped_into_id AS groupedIntoId, parent.company_name AS groupedIntoName,
    c.resolution_note AS note,
    (SELECT u.name FROM audit_event a JOIN user u ON u.id=a.actor_id
      WHERE a.entity_type='directory_contribution' AND a.entity_id=c.id
      ORDER BY a.at DESC, a.rowid DESC LIMIT 1) AS operatorName,
    (SELECT MIN(revision) FROM directory_reference_approval WHERE contribution_id=c.id) AS approvedRevision
  FROM directory_contribution c
  LEFT JOIN directory_contribution parent ON parent.id = c.grouped_into_id
`;

export async function listDirectoryReview(env: Env, actor: Actor, now: Date, filters: ReviewFilters = {}) {
  await requireDirectoryOperator(env, actor);
  const [bucket, createdAt, id] = reviewCursor(filters.cursor);
  const hiddenContacts = new Date(now.getTime() - 30 * day).toISOString();
  const groupFor = optionalText(filters.groupFor, 80, "aporte");
  const candidateQuery = optionalText(filters.candidateQuery, 120, "búsqueda de aporte");
  const search = optionalText(filters.search, 120, "nombre de empresa");
  const status = filters.status === "all" ? null : filters.status ?? null;
  if (status && !["pending", "accepted", "grouped", "discarded"].includes(status)) throw invalid("Selecciona un estado de revisión válido.");
  if (filters.kind && !isModalityKind(filters.kind)) throw invalid("Selecciona una modalidad válida.");
  const [companies, page, metrics, focused, candidates] = await env.DB.batch([
    env.DB.prepare(`
      SELECT c.id, c.slug, c.status, c.current_revision AS revision, c.status_version AS statusVersion,
        c.published_revision AS publishedRevision, r.name, r.site_domain AS siteDomain,
        (SELECT MIN(reviewed_at) FROM directory_modality
          WHERE company_id = c.id AND revision = COALESCE(c.published_revision, c.current_revision)) AS reviewedAt
      FROM directory_company c JOIN directory_revision r ON r.company_id = c.id AND r.revision = c.current_revision
      ORDER BY r.name, c.id
    `),
    env.DB.prepare(`
      ${reviewContributionColumns}
      WHERE (?2 IS NULL OR (c.status <> 'pending') > ?2
        OR ((c.status <> 'pending') = ?2 AND (c.created_at < ?3 OR (c.created_at = ?3 AND c.id > ?4))))
        AND (?6 IS NULL OR c.status=?6) AND (?7 IS NULL OR c.kind=?7)
        AND (?8 IS NULL OR instr(lower(c.company_name),lower(?8))>0)
      ORDER BY (c.status <> 'pending'), c.created_at DESC, c.id
      LIMIT ?5
    `).bind(hiddenContacts, bucket, createdAt, id, reviewPageSize + 1, status, filters.kind || null, search),
    env.DB.prepare(`
      SELECT COUNT(*) AS submitted, COUNT(company_id) AS incorporated,
        (SELECT COALESCE(SUM(count), 0) FROM directory_careers_click) AS careersClicks
      FROM directory_contribution
    `),
    env.DB.prepare(`${reviewContributionColumns} WHERE c.id = ?2`).bind(hiddenContacts, groupFor),
    env.DB.prepare(`
      SELECT candidate.id, candidate.company_name AS companyName
      FROM directory_contribution candidate
      WHERE EXISTS (SELECT 1 FROM directory_contribution target WHERE target.id = ?1 AND target.status = 'pending')
        AND candidate.id <> ?1 AND candidate.status IN ('pending', 'accepted')
        AND (?2 IS NULL OR instr(lower(candidate.company_name), lower(?2)) > 0
          OR instr(lower(candidate.id), lower(?2)) = 1)
      ORDER BY candidate.created_at DESC, candidate.id
      LIMIT 25
    `).bind(groupFor, candidateQuery),
  ]);

  const rows = companies.results as ReviewCompany[];
  const companiesByDomain = new Map<string, { id: string; name: string }[]>();
  for (const { id, name, siteDomain } of rows) {
    const matches = companiesByDomain.get(siteDomain) ?? [];
    if (matches.length < 10) matches.push({ id, name });
    companiesByDomain.set(siteDomain, matches);
  }

  const cutoff = new Date(now.getTime() - 90 * day).toISOString();
  const project = (item: ReviewContribution) => ({
    ...item, suggestedCompanies: item.sourceDomain ? companiesByDomain.get(item.sourceDomain) ?? [] : [],
  });
  const currentPage = (page.results as ReviewContribution[]).slice(0, reviewPageSize);
  const last = currentPage.at(-1);
  const selected = focused.results[0] as ReviewContribution | undefined;
  return {
    companies: rows.map((row) => ({
      ...row, needsReview: row.status === "published" && Boolean(row.reviewedAt && row.reviewedAt < cutoff),
    })),
    contributions: currentPage.map(project),
    nextCursor: last && page.results.length > reviewPageSize
      ? JSON.stringify([last.status === "pending" ? 0 : 1, last.createdAt, last.id]) : null,
    focused: selected ? project(selected) : null,
    candidates: candidates.results as { id: string; companyName: string }[],
    metrics: metrics.results[0] as { submitted: number; incorporated: number; careersClicks: number },
  };
}

export async function readDirectoryDraft(env: Env, actor: Actor, id: string) {
  await requireDirectoryOperator(env, actor);
  const identity = await readCompanyIdentity(env, id);
  if (!identity) throw missing();
  const revision = identity.revision;
  const fields = await env.DB.prepare(`
    SELECT name, country_code AS countryCode, sector, site_url AS siteUrl, careers_url AS careersUrl, note
    FROM directory_revision WHERE company_id = ? AND revision = ?
  `).bind(id, revision).first<Omit<CompanyDraft, "modalities">>();
  if (!fields) throw missing();
  const [modalities, vacancies, history] = await Promise.all([
    reviewedModalities(env, id, revision),
    env.DB.prepare(`
      SELECT kind, title, url, reviewed_at AS reviewedAt, expires_at AS expiresAt
      FROM directory_vacancy WHERE company_id = ? AND revision = ? ORDER BY kind, position
    `).bind(id, revision).all<ReturnType<typeof parseVacancy> & { kind: ModalityKind }>(),
    env.DB.prepare(`
      SELECT a.id, p.revision, p.status, p.reason, a.at, u.name AS operatorName FROM directory_publication p
      JOIN audit_event a ON a.id = p.audit_id LEFT JOIN user u ON u.id=a.actor_id
      WHERE p.company_id = ? ORDER BY a.at DESC, a.rowid DESC LIMIT 20
    `).bind(id).all<{ id: string; revision: number; status: "published" | "archived"; reason: string | null; at: string; operatorName: string | null }>(),
  ]);
  return {
    ...identity, ...fields, history: history.results,
    preview: await projectDirectoryRevision(env, id, revision, new Date()),
    modalities: modalities.results.map((row) => ({
      ...row, sourcePublic: Boolean(row.sourcePublic), roles: JSON.parse(row.roles) as string[],
      destinationCountries: JSON.parse(row.destinationCountries) as string[],
      vacancies: vacancies.results.filter((vacancy) => vacancy.kind === row.kind).map(({ title, url, reviewedAt, expiresAt }) =>
        ({ title, url, reviewedAt, expiresAt })),
    })),
  };
}
