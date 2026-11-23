import { z } from "zod";
import type { Actor } from "../../auth/actor.ts";
import { modalityKinds } from "../directory/directory.ts";
import { CompanyError, requireCompanyAccess, verifiedCompanyMembership } from "./access.ts";

const text = (max: number) => z.string().trim().max(max);
const level = z.enum(["junior", "mid", "senior", "lead"]);
const language = text(35).regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i).toLowerCase();
const overlapHours = z.number().min(0).max(24);
const budget = z.int().nonnegative();
const currencies = new Set(Intl.supportedValuesOf("currency"));
const currency = text(3).toUpperCase().refine((value) => currencies.has(value));
const modality = z.enum(modalityKinds);
const status = z.enum(["draft", "active"]);
const fieldsSchema = z.strictObject({
  title: text(120),
  level: level.nullable(),
  responsibilities: text(4000),
  required: z.array(text(200).min(1)).max(50),
  preferred: z.array(text(200).min(1)).max(50),
  language: language.nullable(),
  overlapHours: overlapHours.nullable(),
  budgetMinMinor: budget.nullable(),
  budgetMaxMinor: budget.nullable(),
  currency: currency.nullable(),
  modality: modality.nullable(),
  visaDestination: text(2).toUpperCase().regex(/^[A-Z]{2}$/).nullable(),
});
const createSchema = fieldsSchema.extend({ status }).partial();
const updateSchema = createSchema.extend({ revision: z.int().positive() });
const activeFieldsSchema = fieldsSchema.extend({
  title: fieldsSchema.shape.title.min(1),
  level,
  responsibilities: fieldsSchema.shape.responsibilities.min(1),
  language,
  overlapHours,
  budgetMinMinor: budget,
  budgetMaxMinor: budget,
  currency,
  modality,
});

type VacancyFields = z.infer<typeof fieldsSchema>;
type VacancyStatus = z.infer<typeof status>;
export type Vacancy = VacancyFields & { id: string; revision: number; status: VacancyStatus };
export type VacancySnapshot = z.infer<typeof activeFieldsSchema> & { id: string };

const blankFields: VacancyFields = {
  title: "",
  level: null,
  responsibilities: "",
  required: [],
  preferred: [],
  language: null,
  overlapHours: null,
  budgetMinMinor: null,
  budgetMaxMinor: null,
  currency: null,
  modality: null,
  visaDestination: null,
};
const fieldLabels: Record<string, string> = {
  title: "el título",
  level: "el nivel",
  responsibilities: "las responsabilidades",
  required: "los requisitos obligatorios",
  preferred: "los requisitos deseables",
  language: "el idioma",
  overlapHours: "el solapamiento horario",
  budgetMinMinor: "el presupuesto mínimo",
  budgetMaxMinor: "el presupuesto máximo",
  currency: "la moneda",
  modality: "la modalidad",
  visaDestination: "el país de destino",
  status: "el estado de la vacante",
  revision: "la revisión de la vacante",
};

export class VacancyError extends CompanyError {
  constructor(status: CompanyError["status"], code: string, message: string, readonly field?: string) {
    super(status, code, message);
  }
}

const invalid = (message: string, field?: string) => new VacancyError(400, "invalid_input", message, field);
const conflict = () =>
  new VacancyError(409, "conflict", "La vacante cambió. Carga la revisión actual antes de guardar.");
const missing = () => new VacancyError(404, "not_found", "No encontramos esta vacante.");

function validated<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  const label = typeof field === "string" && fieldLabels[field];
  if (label) throw invalid("Revisa " + label + ".", field);
  throw invalid("Revisa los datos de la vacante.");
}

function validateState(fields: VacancyFields, status: VacancyStatus) {
  const { budgetMinMinor, budgetMaxMinor } = fields;
  if (budgetMinMinor !== null && budgetMaxMinor !== null && budgetMinMinor > budgetMaxMinor) {
    throw invalid("El presupuesto máximo debe ser mayor o igual al mínimo.", "budgetMaxMinor");
  }
  if (status === "active") {
    validated(activeFieldsSchema, fields);
    if (fields.modality === "visa_sponsorship" && !fields.visaDestination) {
      throw invalid("Indica el país de destino del patrocinio de visa.", "visaDestination");
    }
  }
}

type VacancyRow = { id: string; revision: number; status: VacancyStatus; data_json: string };

function project(row: VacancyRow): Vacancy {
  return {
    ...(JSON.parse(row.data_json) as VacancyFields),
    id: row.id,
    revision: row.revision,
    status: row.status,
  };
}

function vacancyAudit(db: D1Database, actorId: string, action: string, vacancyId: string, at: string) {
  return db.prepare(`
    INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
    SELECT ?, ?, ?, 'vacancy', ?, ? WHERE changes() = 1
  `).bind(crypto.randomUUID(), actorId, action, vacancyId, at);
}

export async function listVacancies(env: Env, actor: Actor, orgId: string): Promise<Vacancy[]> {
  await requireCompanyAccess(env, actor, orgId, { verified: true });
  const { results } = await env.DB.prepare(`
    SELECT id, revision, status, data_json
    FROM vacancy
    WHERE org_id = ?1 AND ${verifiedCompanyMembership("?1", "?2")}
    ORDER BY updated_at DESC, id
  `).bind(orgId, actor.userId).all<VacancyRow>();
  return results.map(project);
}

export async function createVacancy(env: Env, actor: Actor, orgId: string, input: unknown): Promise<Vacancy> {
  await requireCompanyAccess(env, actor, orgId, { verified: true });
  const { status = "draft", ...changes } = validated(createSchema, input);
  const fields = { ...blankFields, ...changes };
  validateState(fields, status);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const write = env.DB.prepare(`
    INSERT INTO vacancy (id, org_id, status, revision, data_json, created_at, updated_at)
    SELECT ?1, ?2, ?3, 1, ?4, ?5, ?5 WHERE ${verifiedCompanyMembership("?2", "?6")}
    RETURNING id, revision, status, data_json
  `).bind(id, orgId, status, JSON.stringify(fields), now, actor.userId);
  const [created] = await env.DB.batch<VacancyRow>([
    write,
    vacancyAudit(env.DB, actor.userId, `vacancy.created.${status}`, id, now),
  ]);
  const row = created.results[0];
  if (!row) {
    await requireCompanyAccess(env, actor, orgId, { verified: true });
    throw new VacancyError(409, "conflict", "El acceso a la empresa cambió. Vuelve a intentarlo.");
  }
  return project(row);
}

export async function updateVacancy(
  env: Env, actor: Actor, orgId: string, vacancyId: string, input: unknown,
): Promise<Vacancy> {
  await requireCompanyAccess(env, actor, orgId, { verified: true });
  const current = await env.DB.prepare(`
    SELECT id, revision, status, data_json
    FROM vacancy
    WHERE org_id = ?1 AND id = ?2 AND ${verifiedCompanyMembership("?1", "?3")}
  `).bind(orgId, vacancyId, actor.userId).first<VacancyRow>();
  if (!current) {
    await requireCompanyAccess(env, actor, orgId, { verified: true });
    throw missing();
  }
  const { revision, status = current.status, ...changes } = validated(updateSchema, input);
  if (revision !== current.revision) throw conflict();
  const fields = { ...(JSON.parse(current.data_json) as VacancyFields), ...changes };
  validateState(fields, status);
  const now = new Date().toISOString();
  let action = `vacancy.updated.${status}`;
  if (status !== current.status) {
    action = status === "active" ? "vacancy.activated" : "vacancy.returned_to_draft";
  }
  const write = env.DB.prepare(`
    UPDATE vacancy
    SET status = ?1, data_json = ?2, revision = revision + 1, updated_at = ?3
    WHERE org_id = ?4 AND id = ?5 AND revision = ?6 AND ${verifiedCompanyMembership("?4", "?7")}
    RETURNING id, revision, status, data_json
  `).bind(status, JSON.stringify(fields), now, orgId, vacancyId, revision, actor.userId);
  const [result] = await env.DB.batch<VacancyRow>([
    write,
    vacancyAudit(env.DB, actor.userId, action, vacancyId, now),
  ]);
  const updated = result.results[0];
  if (!updated) {
    await requireCompanyAccess(env, actor, orgId, { verified: true });
    throw conflict();
  }
  return project(updated);
}

// Quien crea el caso autoriza el acceso a la empresa y guarda su propia copia de esta lectura.
export async function readActiveVacancy(env: Env, orgId: string, vacancyId: string): Promise<VacancySnapshot | null> {
  const row = await env.DB.prepare(`
    SELECT id, data_json FROM vacancy WHERE org_id = ? AND id = ? AND status = 'active'
  `).bind(orgId, vacancyId).first<Pick<VacancyRow, "id" | "data_json">>();
  return row ? { ...(JSON.parse(row.data_json) as Omit<VacancySnapshot, "id">), id: row.id } : null;
}
