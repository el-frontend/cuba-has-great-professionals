import { z } from "zod";
import { readOwnedCv } from "../profiles/cv.ts";
import { casePermission } from "./access.ts";
import { conflict, EvaluationError, invalid, missing, type CaseAccess } from "./model.ts";
import { materialRetentionPredicate } from "./retention.ts";

const textMaterial = z.strictObject({
  kind: z.literal("text"), text: z.string().trim().min(1).max(5000).refine((value) => !value.includes("\0")),
});
const referenceMaterial = z.strictObject({
  kind: z.literal("reference"),
  url: z.string().trim().max(2048).pipe(z.url({ protocol: /^https$/, normalize: true })).refine((value) => {
    const url = URL.parse(value);
    return url !== null && !url.username && !url.password;
  }),
});
const cvMaterial = z.strictObject({ kind: z.literal("cv") });
const materialInput = z.discriminatedUnion("kind", [textMaterial, referenceMaterial, cvMaterial]);
export type MaterialInput = z.input<typeof materialInput> | { kind: "pdf"; file: File };

export type CaseMaterialView = {
  id: string;
  kind: MaterialInput["kind"];
  fileName: string | null;
  url: string | null;
  text: string | null;
  createdAt: string;
};

const materialFields = `material.id, material.kind, material.file_name AS fileName,
  material.reference_url AS url, material.body_text AS text, material.created_at AS createdAt`;
const canShare = `evaluation_case.participation = 'accepted' AND evaluation_case.case_status = 'open'
  AND consent.response = 'accept'`;
const canRead = `evaluation_case.participation = 'accepted'
  AND evaluation_case.case_status IN ('open', 'delivered') AND (${materialRetentionPredicate})`;
export const maximumMaterialBytes = 5 * 1024 * 1024;
const maximumCaseMaterials = 20;
const maximumCaseAttachmentBytes = 25 * 1024 * 1024;
const uploadLifetimeMs = 15 * 60_000;
const nowSql = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export async function listCaseMaterials(env: Env, access: CaseAccess): Promise<CaseMaterialView[] | null> {
  if (access.audience === "company") return null;
  const permission = casePermission(access);
  const { results } = await env.DB.prepare(`
    SELECT ${materialFields} FROM evaluation_case
    LEFT JOIN evaluation_material material ON material.case_id = evaluation_case.id
      AND material.state = 'available' AND (${canRead})
    WHERE evaluation_case.id = ? AND (${permission.sql})
    ORDER BY material.created_at DESC, material.id
  `).bind(access.case.id, ...(permission.bindings ?? [])).all<CaseMaterialView | { id: null }>();
  if (!results.length) return null;
  return results.filter((result) => result.id !== null);
}

type Attachment = { fileName: string; objectKey: string };

function readAttachment(env: Env, access: CaseAccess, materialId: string) {
  const permission = casePermission(access);
  return env.DB.prepare(`
    SELECT material.file_name AS fileName, material.object_key AS objectKey
    FROM evaluation_case JOIN evaluation_material material ON material.case_id = evaluation_case.id
    WHERE evaluation_case.id = ? AND material.id = ? AND material.state = 'available'
      AND material.kind IN ('pdf', 'cv') AND (${canRead}) AND (${permission.sql})
  `).bind(access.case.id, materialId, ...(permission.bindings ?? [])).first<Attachment>();
}

export async function readCaseMaterial(env: Env, access: CaseAccess, materialId: string): Promise<Response | null> {
  if (access.audience === "company") return null;
  const attachment = await readAttachment(env, access, materialId);
  if (!attachment) return null;
  const object = await env.DOCUMENTS.get(attachment.objectKey);
  if (!object) return null;
  if ((await readAttachment(env, access, materialId))?.objectKey !== attachment.objectKey) {
    await object.body.cancel().catch(() => {});
    return null;
  }
  const encodedName = encodeURIComponent(attachment.fileName).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16));
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="documento.pdf"; filename*=UTF-8''${encodedName}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

type StorageInput = {
  id: string;
  kind: MaterialInput["kind"];
  fileName: string | null;
  url: string | null;
  text: string | null;
  objectKey: string | null;
  sourceCvId: string | null;
  sourceCvVersion: number | null;
};

async function insertMaterial(env: Env, access: CaseAccess, input: StorageInput, attachmentBytes = 0) {
  const permission = casePermission(access);
  const now = new Date();
  const createdAt = now.toISOString();
  const state = input.objectKey ? "reserved" : "available";
  const reservationExpiresAt = input.objectKey ? new Date(now.getTime() + uploadLifetimeMs).toISOString() : null;
  const caseScope = `FROM evaluation_case JOIN evaluation_candidate_decision consent ON consent.case_id = evaluation_case.id
    WHERE evaluation_case.id = ? AND (${permission.sql}) AND (${canShare})`;
  const caseBindings = [access.case.id, ...(permission.bindings ?? [])];
  // Attachments written before size tracking count at the per-file limit.
  const quota = `EXISTS (
    SELECT COUNT(*) FROM evaluation_material
    WHERE case_id = evaluation_case.id AND state IN ('reserved', 'available')
    HAVING COUNT(*) < ? AND COALESCE(SUM(CASE WHEN object_key IS NOT NULL
      THEN COALESCE(attachment_bytes, ?) ELSE 0 END), 0) + ? <= ?
  )`;
  const quotaBindings = [maximumCaseMaterials, maximumMaterialBytes, attachmentBytes, maximumCaseAttachmentBytes];
  const saved = await env.DB.prepare(`
    INSERT INTO evaluation_material (
      id, case_id, kind, state, object_key, file_name, reference_url, body_text, source_cv_id, source_cv_version,
      consent_version, consent_recorded_at, reservation_expires_at, created_at, available_at, shared_by, attachment_bytes
    )
    SELECT ?, evaluation_case.id, ?, ?, ?, ?, ?, ?, ?, ?, consent.disclosure_version, consent.recorded_at, ?, ?, ?, ?, ?
    ${caseScope} AND ${quota}
    RETURNING id, kind, file_name AS fileName, reference_url AS url, body_text AS text, created_at AS createdAt
  `).bind(
    input.id, input.kind, state, input.objectKey, input.fileName, input.url, input.text, input.sourceCvId,
    input.sourceCvVersion, reservationExpiresAt, createdAt, input.objectKey ? null : createdAt,
    access.actor?.userId ?? null, input.objectKey ? attachmentBytes : null, ...caseBindings, ...quotaBindings,
  ).first<CaseMaterialView>();
  if (saved) return saved;
  if (await env.DB.prepare(`SELECT 1 ${caseScope} AND NOT ${quota}`).bind(...caseBindings, ...quotaBindings).first()) {
    throw new EvaluationError(429, "evaluation_material_limit", "Alcanzaste el límite de materiales de esta evaluación.");
  }
  throw conflict();
}

function promoteAttachment(env: Env, access: CaseAccess, id: string) {
  const permission = casePermission(access);
  return env.DB.prepare(`
    UPDATE evaluation_material SET state = 'available', available_at = ${nowSql}
    WHERE id = ? AND state = 'reserved' AND reservation_expires_at > ${nowSql}
      AND EXISTS (
        SELECT 1 FROM evaluation_case JOIN evaluation_candidate_decision consent ON consent.case_id = evaluation_case.id
        WHERE evaluation_case.id = evaluation_material.case_id AND evaluation_case.id = ?
          AND (${permission.sql}) AND (${canShare})
          AND consent.disclosure_version = evaluation_material.consent_version
          AND consent.recorded_at = evaluation_material.consent_recorded_at
      )
    RETURNING id
  `).bind(id, access.case.id, ...(permission.bindings ?? [])).first();
}

async function discardAttachment(env: Env, id: string, objectKey: string) {
  await Promise.allSettled([
    env.DB.prepare(`
      UPDATE evaluation_material
      SET state = 'abandoned', file_name = NULL, source_cv_id = NULL, source_cv_version = NULL
      WHERE id = ? AND state = 'reserved'
    `).bind(id).run(),
    env.DOCUMENTS.delete(objectKey),
  ]);
}

function validateFile(file: File) {
  const name = file.name.trim().normalize("NFC");
  if (file.type !== "application/pdf" || !name.toLowerCase().endsWith(".pdf")
      || name.length > 160 || /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) {
    throw invalid("Selecciona un documento PDF con un nombre válido.");
  }
  if (file.size > maximumMaterialBytes) throw invalid("El PDF supera el máximo de 5 MiB.");
  return name;
}

function checkPdf(bytes: ArrayBuffer) {
  if (bytes.byteLength > maximumMaterialBytes) throw invalid("El PDF supera el máximo de 5 MiB.");
  if (new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(5, bytes.byteLength))) !== "%PDF-") {
    throw invalid("El archivo debe empezar con una cabecera PDF válida.");
  }
  return bytes;
}

export async function shareCaseMaterial(env: Env, access: CaseAccess, input: MaterialInput): Promise<CaseMaterialView> {
  if (access.audience !== "candidate") throw missing();
  const parsed = input?.kind !== "pdf" ? materialInput.safeParse(input) : null;
  if (parsed && !parsed.success) throw invalid();

  const id = crypto.randomUUID();
  const fields: StorageInput = {
    id, kind: input.kind, fileName: null, url: null, text: null, objectKey: null, sourceCvId: null, sourceCvVersion: null,
  };
  let bytes: ArrayBuffer | null = null;
  if (input.kind === "pdf") {
    if (!(input.file instanceof File)) throw invalid();
    fields.fileName = validateFile(input.file);
    bytes = checkPdf(await input.file.arrayBuffer());
  } else if (input.kind === "cv") {
    if (!access.actor || access.sessionHash) throw missing("No encontramos un CV de tu perfil.");
    const owned = await readOwnedCv(env, access.actor.userId);
    if (!owned) throw missing("No encontramos un CV de tu perfil.");
    const original = await env.DOCUMENTS.get(owned.objectKey);
    if (!original) throw missing("No encontramos un CV de tu perfil.");
    if (original.size > maximumMaterialBytes) {
      await original.body.cancel().catch(() => {});
      throw invalid("El PDF supera el máximo de 5 MiB.");
    }
    fields.fileName = "cv.pdf";
    fields.sourceCvId = owned.id;
    fields.sourceCvVersion = owned.version;
    bytes = checkPdf(await original.arrayBuffer());
  } else if (parsed?.success) {
    if (parsed.data.kind === "text") fields.text = parsed.data.text;
    if (parsed.data.kind === "reference") fields.url = parsed.data.url;
  }

  if (!bytes) return insertMaterial(env, access, fields);

  const objectKey = `evaluation-materials/${id}`;
  const reserved = await insertMaterial(env, access, { ...fields, objectKey }, bytes.byteLength);
  try {
    await env.DOCUMENTS.put(objectKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
  } catch (error) {
    await discardAttachment(env, id, objectKey);
    throw error;
  }

  const promoted = await promoteAttachment(env, access, id);
  if (!promoted) {
    await discardAttachment(env, id, objectKey);
    throw conflict();
  }
  return reserved;
}
