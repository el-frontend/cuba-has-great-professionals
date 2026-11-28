import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { cvState, deleteCv, purgeDetachedProfileCvs, readOwnedCv, replaceCv, setCvCompanySharing } from "../../workers/modules/profiles/cv";
import { saveOwnProfile } from "../../workers/modules/profiles/profiles";
import { account, migrate, minimum, upload } from "./fixture";
beforeAll(migrate);
it("conserva el PDF tras errores, publica una sola versión y limita la limpieza a documentos desprendidos", async () => {
  const { userId } = await account();
  const profile = await saveOwnProfile(env, userId, 0, minimum);
  const first = await replaceCv(env, userId, upload(profile.id, 0));
  const owned = await readOwnedCv(env, userId);
  expect(Object.keys(first).sort()).toEqual(["fileName", "id", "sharedWithCompanies", "version"]);
  expect(first.sharedWithCompanies).toBe(false);
  await expect(setCvCompanySharing(env, (await account()).userId, profile.id, 1, true)).rejects.toMatchObject({ status: 409 });
  expect((await setCvCompanySharing(env, userId, profile.id, 1, true)).sharedWithCompanies).toBe(true);
  expect(await readOwnedCv(env, (await account()).userId)).toBeNull();
  for (const bad of [
    upload(profile.id, 1, "texto"),
    { ...upload(profile.id, 1), contentType: "text/plain" },
    upload(profile.id, 1, "%PDF-" + "x".repeat(5 * 1024 * 1024)),
  ]) {
    await expect(replaceCv(env, userId, bad)).rejects.toThrow();
  }
  const failed = {
    ...env,
    DOCUMENTS: {
      put: async () => {
        throw new Error("R2");
      },
    } as unknown as R2Bucket,
  };
  await expect(replaceCv(failed, userId, upload(profile.id, 1))).rejects.toThrow();
  expect(await readOwnedCv(env, userId)).toEqual(owned);
  const race = await Promise.allSettled([
    replaceCv(env, userId, upload(profile.id, 1)),
    replaceCv(env, userId, upload(profile.id, 1)),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await readOwnedCv(env, userId))?.version).toBe(2);
  expect((await cvState(env, userId)).cv?.sharedWithCompanies).toBe(false);
  await expect(setCvCompanySharing(env, userId, profile.id, 1, true)).rejects.toMatchObject({ status: 409 });
  await env.DOCUMENTS.put("cases/test.pdf", "case");
  await purgeDetachedProfileCvs(env, new Date());
  expect(await env.DOCUMENTS.get(owned!.objectKey)).toBeNull();
  expect(await env.DOCUMENTS.get("cases/test.pdf")).toBeTruthy();
  expect(await env.DOCUMENTS.get((await readOwnedCv(env, userId))!.objectKey)).toBeTruthy();
  await deleteCv(env, userId, 2, profile.id);
  await deleteCv(env, userId, 2, profile.id);
  expect(await readOwnedCv(env, userId)).toBeNull();
  expect((await replaceCv(env, userId, upload(profile.id, 3))).version).toBe(4);
  await expect(deleteCv(env, userId, 2, profile.id)).rejects.toMatchObject({ status: 409 });
});
it("acepta exactamente 5 MiB y reconoce el reintento de una carga confirmada", async () => {
  const { userId } = await account();
  const profile = await saveOwnProfile(env, userId, 0, {});
  const content = "%PDF-" + "0".repeat(5 * 1024 * 1024 - 5);
  const data = upload(profile.id, 0, content);
  const saved = await replaceCv(env, userId, data);
  const again = await replaceCv(env, userId, { ...upload(profile.id, 0, content), uploadId: data.uploadId });
  await expect(
    replaceCv(env, userId, { ...upload(profile.id, 0), uploadId: data.uploadId }),
  ).rejects.toMatchObject({
    status: 409,
  });
  expect(again).toEqual(saved);
  expect(again.version).toBe(1);
});
it("reintenta la limpieza fallida y vence únicamente preparaciones antiguas", async () => {
  const { userId } = await account();
  const profile = await saveOwnProfile(env, userId, 0, {});
  const now = new Date();
  for (const [id, date] of [
    ["expired", new Date(+now - 48 * 3600 * 1000)],
    ["recent", now],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO profile_document(id,profile_id,upload_id,object_key,file_name,content_sha256,expected_version,state,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        profile.id,
        id,
        "profile-cvs/" + id,
        "prueba.pdf",
        "0".repeat(64),
        0,
        "preparing",
        date.toISOString(),
      )
      .run();
    await env.DOCUMENTS.put("profile-cvs/" + id, "%PDF-");
  }
  await purgeDetachedProfileCvs(
    {
      ...env,
      DOCUMENTS: {
        delete: async () => {
          throw new Error("desconectado");
        },
      } as unknown as R2Bucket,
    },
    now,
  );
  expect(await env.DOCUMENTS.get("profile-cvs/expired")).toBeTruthy();
  await purgeDetachedProfileCvs(env, new Date(+now + 3600 * 1000));
  expect(await env.DOCUMENTS.get("profile-cvs/expired")).toBeNull();
  expect(await env.DOCUMENTS.get("profile-cvs/recent")).toBeTruthy();
});
it("limpia una referencia huérfana cuando la cuenta desaparece", async () => {
  const { userId } = await account();
  const profile = await saveOwnProfile(env, userId, 0, minimum);
  await replaceCv(env, userId, upload(profile.id, 0));
  const cv = await readOwnedCv(env, userId);
  await env.DB.prepare("DELETE FROM user WHERE id=?").bind(userId).run();
  await purgeDetachedProfileCvs(env, new Date());
  expect(await env.DOCUMENTS.get(cv!.objectKey)).toBeNull();
});
