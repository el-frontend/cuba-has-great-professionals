import { z } from "zod";
import { verifiedCompanyMembership, type CompanyAccess } from "../companies/access.ts";
import { conflict, invalid, missing, ProfileError, requireProfileId } from "./model.ts";
import { activeOwner } from "./model.ts";

export type OwnedCv = { id: string; objectKey: string; version: number; contentType: "application/pdf" };
export type CvMetadata = { id: string; version: number; fileName: string; sharedWithCompanies: boolean };
type CvMetadataRow = Omit<CvMetadata, "sharedWithCompanies"> & { sharedWithCompanies: 0 | 1 };
type CvObject = { objectKey: string; fileName: string };
const cvColumns = "d.id,cv_version AS version,d.file_name AS fileName,d.share_with_companies AS sharedWithCompanies";
const metadata = (row: CvMetadataRow): CvMetadata => ({ ...row, sharedWithCompanies: !!row.sharedWithCompanies });
export type CvUpload = {
  expectedProfileId: string;
  uploadId: string;
  expectedVersion: number;
  fileName: string;
  contentType: string;
  body: ReadableStream<Uint8Array>;
};
const maxBytes = 5 * 1024 * 1024;
const ownerWhere = `user_id=? AND removal_id IS NULL AND ${activeOwner}`;
export async function cvState(
  env: Env,
  userId: string,
): Promise<{ cv: CvMetadata | null; cvVersion: number }> {
  const row = await env.DB.prepare(
    `SELECT ${cvColumns} FROM professional_profile
    LEFT JOIN profile_document d ON cv_id=d.id AND d.state='current' WHERE ${ownerWhere}`,
  )
    .bind(userId)
    .first<CvMetadataRow>();
  return {
    cv: row?.id ? metadata(row) : null,
    cvVersion: row?.version ?? 0,
  };
}
export async function readOwnedCv(env: Env, userId: string): Promise<OwnedCv | null> {
  return env.DB.prepare(
    `SELECT d.id,d.object_key AS objectKey,cv_version AS version,'application/pdf' AS contentType FROM professional_profile
    JOIN profile_document d ON d.id=cv_id AND d.state='current' WHERE ${ownerWhere}`,
  )
    .bind(userId)
    .first();
}
async function pdfBytes(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ProfileError(413, "file_too_large", "El PDF supera el máximo de 5 MiB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-")
    throw invalid("El archivo debe empezar con una cabecera PDF válida.");
  return bytes;
}
export async function replaceCv(env: Env, userId: string, upload: CvUpload): Promise<CvMetadata> {
  const { uploadId, expectedVersion, expectedProfileId } = upload;
  requireProfileId(expectedProfileId);
  const fileName = upload.fileName.trim().normalize("NFC");
  if (!z.uuid().safeParse(uploadId).success || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
    throw invalid("Revisa la versión y el identificador de la carga.");
  if (upload.contentType !== "application/pdf")
    throw new ProfileError(415, "invalid_type", "Selecciona un documento PDF.");
  if (
    !fileName ||
    fileName.length > 160 ||
    /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(fileName) ||
    !fileName.toLowerCase().endsWith(".pdf")
  )
    throw invalid("Usa un nombre de archivo PDF válido.");
  const bytes = await pdfBytes(upload.body);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = crypto.randomUUID(),
    objectKey = "profile-cvs/" + crypto.randomUUID(),
    now = new Date().toISOString();
  const inserted = await env.DB.prepare(
    `INSERT INTO profile_document(id,profile_id,upload_id,object_key,file_name,content_sha256,expected_version,state,created_at)
    SELECT ?,id,?,?,?,?,?,'preparing',? FROM professional_profile WHERE ${ownerWhere} AND professional_profile.id=? AND cv_version=?
    ON CONFLICT(profile_id,upload_id) DO NOTHING RETURNING id`,
  )
    .bind(
      id,
      uploadId,
      objectKey,
      fileName,
      hash,
      expectedVersion,
      now,
      userId,
      expectedProfileId,
      expectedVersion,
    )
    .first();
  if (!inserted) {
    const prior = await env.DB.prepare(
      `SELECT ${cvColumns} FROM professional_profile
      JOIN profile_document d ON cv_id=d.id WHERE ${ownerWhere} AND professional_profile.id=? AND d.upload_id=? AND d.expected_version=? AND d.file_name=? AND d.content_sha256=?`,
    )
      .bind(userId, expectedProfileId, uploadId, expectedVersion, fileName, hash)
      .first<CvMetadataRow>();
    if (prior) return metadata(prior);
    throw conflict();
  }
  try {
    await env.DOCUMENTS.put(objectKey, bytes, { httpMetadata: { contentType: "application/pdf" } });
  } catch (error) {
    await detachPreparation(env, id);
    throw error;
  }
  const [promoted] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE professional_profile SET cv_id=?,cv_version=cv_version+1 WHERE ${ownerWhere} AND professional_profile.id=? AND cv_version=?
      AND EXISTS(SELECT 1 FROM profile_document WHERE id=? AND profile_id=professional_profile.id AND state='preparing') RETURNING id`,
    ).bind(id, userId, expectedProfileId, expectedVersion, id),
    env.DB.prepare(
      `UPDATE profile_document SET state='detached' WHERE state='current' AND profile_id=(SELECT id FROM professional_profile WHERE cv_id=?)`,
    ).bind(id),
    env.DB.prepare(
      `UPDATE profile_document SET state='current' WHERE id=? AND EXISTS(SELECT 1 FROM professional_profile WHERE cv_id=?)`,
    ).bind(id, id),
  ]);
  if (!promoted.results.length) {
    await detachPreparation(env, id);
    // Un limpiador pudo vencer y borrar el registro durante una escritura particularmente lenta.
    await env.DOCUMENTS.delete(objectKey);
    throw conflict();
  }
  return { id, version: expectedVersion + 1, fileName, sharedWithCompanies: false };
}
function detachPreparation(env: Env, id: string) {
  return env.DB.prepare(
    "UPDATE profile_document SET state='detached',upload_id='aborted/'||id WHERE id=? AND state='preparing'",
  )
    .bind(id)
    .run();
}
export async function deleteCv(env: Env, userId: string, expectedVersion: number, expectedProfileId: string) {
  requireProfileId(expectedProfileId);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)
    throw invalid("Revisa la versión del documento.");
  const [changed, , current] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE professional_profile SET cv_id=NULL,cv_version=cv_version+1 WHERE ${ownerWhere} AND professional_profile.id=? AND cv_version=? AND cv_id IS NOT NULL RETURNING id`,
    ).bind(userId, expectedProfileId, expectedVersion),
    env.DB.prepare(
      `UPDATE profile_document SET state='detached' WHERE state='current' AND profile_id=(
      SELECT id FROM professional_profile WHERE ${ownerWhere} AND professional_profile.id=? AND cv_id IS NULL AND cv_version=?)`,
    ).bind(userId, expectedProfileId, expectedVersion + 1),
    env.DB.prepare(`SELECT cv_id,cv_version FROM professional_profile WHERE ${ownerWhere} AND id=?`).bind(
      userId,
      expectedProfileId,
    ),
  ]);
  const row = current.results[0] as { cv_id: string | null; cv_version: number } | undefined;
  if (!row) throw conflict();
  if (
    !changed.results.length &&
    !(row.cv_id === null && (row.cv_version === expectedVersion + 1 || row.cv_version === expectedVersion))
  )
    throw conflict();
}
export async function downloadCv(env: Env, userId: string) {
  const owned = await env.DB.prepare(
    `SELECT d.object_key AS objectKey,d.file_name AS fileName FROM professional_profile
    JOIN profile_document d ON d.id=cv_id AND d.state='current' WHERE ${ownerWhere}`,
  )
    .bind(userId)
    .first<CvObject>();
  return cvResponse(env, owned);
}

export async function setCvCompanySharing(env: Env, userId: string, profileId: string, version: number, share: boolean) {
  const cv = await env.DB.prepare(
    `UPDATE profile_document SET share_with_companies=? WHERE state='current' AND id=(
      SELECT cv_id FROM professional_profile WHERE ${ownerWhere} AND id=? AND cv_version=?
    ) RETURNING id,file_name AS fileName,share_with_companies AS sharedWithCompanies`,
  ).bind(Number(share), userId, profileId, version).first<Omit<CvMetadataRow, "version">>();
  if (!cv) throw conflict();
  return metadata({ ...cv, version });
}

export function readSharedCv(env: Env, access: CompanyAccess, profileId: string) {
  return env.DB.prepare(`
    SELECT d.object_key AS objectKey,d.file_name AS fileName
    FROM searchable_profile_fields s
    JOIN professional_profile p ON p.id=s.profile_id
    JOIN profile_document d ON d.id=p.cv_id AND d.profile_id=p.id
    WHERE ${verifiedCompanyMembership("?1", "?2")} AND s.profile_id=?3
      AND d.state='current' AND d.share_with_companies=1
  `).bind(access.orgId, access.userId, profileId).first<CvObject>();
}

export async function downloadSharedCv(env: Env, access: CompanyAccess, profileId: string) {
  return cvResponse(env, await readSharedCv(env, access, profileId));
}

async function cvResponse(env: Env, cv: CvObject | null) {
  if (!cv) throw missing();
  const object = await env.DOCUMENTS.get(cv.objectKey);
  if (!object) throw missing();
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition":
        "attachment; filename=\"cv.pdf\"; filename*=UTF-8''" +
        encodeURIComponent(cv.fileName).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16)),
    },
  });
}
export async function purgeDetachedProfileCvs(env: Env, now: Date): Promise<number> {
  const expired = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE profile_document SET state='detached' WHERE profile_id IS NULL AND state='current'",
    ),
    env.DB.prepare(
      "UPDATE profile_document SET state='detached',upload_id='expired/'||id WHERE state='preparing' AND created_at<=?",
    ).bind(expired),
  ]);
  const rows = await env.DB.prepare(
    `SELECT id,object_key FROM profile_document WHERE state='detached' AND retry_after<=? AND NOT EXISTS(
    SELECT 1 FROM professional_profile p WHERE p.cv_id=profile_document.id) ORDER BY retry_after,created_at,id LIMIT 20`,
  )
    .bind(now.toISOString())
    .all<{ id: string; object_key: string }>();
  let removed = 0;
  for (const row of rows.results) {
    try {
      await env.DOCUMENTS.delete(row.object_key);
    } catch {
      const retryAfter = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
      await env.DB.prepare("UPDATE profile_document SET retry_after=? WHERE id=? AND state='detached'")
        .bind(retryAfter, row.id)
        .run();
      continue;
    }
    const result = await env.DB.prepare("DELETE FROM profile_document WHERE id=? AND state='detached'")
      .bind(row.id)
      .run();
    removed += result.meta.changes;
  }
  return removed;
}
