import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { profileRoutes } from "../../workers/modules/profiles/routes";
import { decidePortfolio, listPortfolioReviews, readOwnPortfolio, submitPortfolio, withdrawOwnPortfolio, withdrawReviewedPortfolio } from "../../workers/modules/profiles/portfolio-review";
import { listPublicPortfolios, readPublicPortfolio } from "../../workers/modules/profiles/public-portfolios";
import {
  readOwnProfile,
  readProfileContactTarget,
  readSearchableProfile,
  readSearchableProfiles,
  saveOwnProfile,
} from "../../workers/modules/profiles/profiles";
import { account, migrate, minimum } from "./fixture";
beforeAll(migrate);
it("el guardado del perfil jamás publica por medio de la bandera antigua", async () => {
  const owner = await account();
  const profile = await saveOwnProfile(env, owner.userId, 0, { ...minimum, publishPublic: true });
  expect(await readPublicPortfolio(env, profile.id)).toBeNull();
  expect(await readSearchableProfile(env, profile.id)).toMatchObject({ id: profile.id });
});

it("pagina por publicación y excluye los campos que el profesional mantiene privados", async () => {
  const [firstOwner, secondOwner, privateOwner, operator] = await Promise.all([account(), account(), account(), account(true)]);
  const [first, second, hidden] = await Promise.all([
    saveOwnProfile(env, firstOwner.userId, 0, { ...minimum, publishPublic: true, skills: [...minimum.skills, "Next"] }),
    saveOwnProfile(env, secondOwner.userId, 0, {
      ...minimum,
      publishPublic: true,
      contactAllowed: true,
      salaryExpectation: "Salario privado",
      links: [{ kind: "website", url: "https://example.test/privado" }],
      projects: [{ id: crypto.randomUUID(), name: "Proyecto privado", url: "https://example.test/proyecto", contribution: "", technologies: [], outcome: "" }],
    }),
    saveOwnProfile(env, privateOwner.userId, 0, minimum),
  ]);
  for (const [owner, profile] of [[firstOwner, first], [secondOwner, second]] as const) {
    await submitPortfolio(env, owner, profile.id, profile.revision);
    const { latest } = await readOwnPortfolio(env, owner);
    await decidePortfolio(env, operator, latest!.id, "approved", "");
  }
  await env.DB.prepare("UPDATE portfolio_publication SET published_at = ? WHERE profile_id = ?")
    .bind("2026-11-21T12:00:00.000Z", first.id).run();
  await env.DB.prepare("UPDATE portfolio_publication SET published_at = ? WHERE profile_id = ?")
    .bind("2026-11-22T12:00:00.000Z", second.id).run();
  await saveOwnProfile(env, firstOwner.userId, first.revision, { ...minimum, expectedProfileId: first.id });

  const filtered = await listPublicPortfolios(env, 1, null, "sql");
  expect(filtered.items.map(({ id }) => id)).toEqual([second.id]);
  expect(filtered.nextCursor).toBeTruthy();
  expect((await listPublicPortfolios(env, 1, filtered.nextCursor, "sql")).items.map(({ id }) => id)).toEqual([first.id]);
  expect((await listPublicPortfolios(env, 1, null, "TypeScript")).items).toEqual([]);
  expect((await listPublicPortfolios(env, 2, null, "Next.js")).items.map(({ id }) => id)).toEqual([first.id]);

  const latest = await listPublicPortfolios(env, 1);
  expect(latest.items.map(({ id }) => id)).toEqual([second.id]);
  expect(latest.nextCursor).toBeTruthy();
  expect((await listPublicPortfolios(env, 1, latest.nextCursor)).items.map(({ id }) => id)).toEqual([first.id]);
  expect(latest.items[0].projectName).toBeNull();
  expect(await readPublicPortfolio(env, hidden.id)).toBeNull();
  const detail = await readPublicPortfolio(env, second.id);
  expect(detail).toEqual({
    id: second.id, displayName: "Sol", primaryRole: "Ingeniera de Datos", skills: ["SQL"],
    publishedAt: "2026-11-22T12:00:00.000Z", projects: [], links: [],
  });
});

it("modera una copia inmutable y mantiene fuera de la web los cambios y permisos retirados", async () => {
  const [owner, operator, other] = await Promise.all([account(), account(true), account()]);
  const link = { kind: "website" as const, url: "https://example.test/inicial" };
  const profile = await saveOwnProfile(env, owner.userId, 0, { ...minimum, shareLinks: true, links: [link] });
  const submit = (revision: number) => submitPortfolio(env, owner, profile.id, revision);
  const save = (revision: number, fields: Parameters<typeof saveOwnProfile>[3]) => saveOwnProfile(env, owner.userId, revision, {
    ...minimum, ...fields, expectedProfileId: profile.id,
  });
  await Promise.all([submit(profile.revision), submit(profile.revision)]);
  const { latest: request } = await readOwnPortfolio(env, owner);
  expect(request).toMatchObject({ status: "pending", snapshot: { links: [link] } });
  await expect(listPortfolioReviews(env, other, { status: "pending", search: "" })).rejects.toMatchObject({ status: 403 });
  await expect(decidePortfolio(env, owner, request!.id, "approved", "")).rejects.toMatchObject({ status: 403 });
  expect(await readPublicPortfolio(env, profile.id)).toBeNull();
  expect((await listPortfolioReviews(env, operator, { status: "pending", search: "Sol" })).items).toEqual([request]);
  const privateEdit = await save(1, { shareLinks: true, links: [link], salaryExpectation: "Privado" });
  expect((await readOwnPortfolio(env, owner)).latest?.status).toBe("pending");
  const decisions = await Promise.allSettled([
    decidePortfolio(env, operator, request!.id, "approved", ""),
    decidePortfolio(env, operator, request!.id, "approved", ""),
  ]);
  expect(decisions.filter(decision => decision.status === "fulfilled")).toHaveLength(1);
  expect(await readPublicPortfolio(env, profile.id)).toMatchObject({ links: [link], displayName: minimum.displayName });

  const edited = await save(privateEdit.revision, { displayName: "Sol Nueva", shareLinks: true, links: [link] });
  await submit(edited.revision);
  const update = (await readOwnPortfolio(env, owner)).latest!;
  expect(update.status).toBe("pending");
  const revoked = await save(edited.revision, { displayName: "Sol Nueva", links: [link], shareLinks: false });
  expect((await readOwnPortfolio(env, owner)).latest?.status).toBe("superseded");
  await expect(decidePortfolio(env, operator, update.id, "approved", "")).rejects.toMatchObject({ status: 409 });
  const reenabled = await save(revoked.revision, { displayName: "Sol Nueva", shareLinks: true, links: [link] });
  expect(await readPublicPortfolio(env, profile.id)).toMatchObject({ links: [], displayName: minimum.displayName });

  await submit(reenabled.revision);
  const corrected = (await readOwnPortfolio(env, owner)).latest!;
  await expect(decidePortfolio(env, operator, corrected.id, "changes_requested", "")).rejects.toMatchObject({ status: 400 });
  await decidePortfolio(env, operator, corrected.id, "changes_requested", "Aclarar el enlace profesional");
  expect((await readOwnPortfolio(env, owner)).latest?.reason).toBe("Aclarar el enlace profesional");
  await withdrawReviewedPortfolio(env, operator, request!.id, "Se retiró la referencia profesional");
  expect(await readPublicPortfolio(env, profile.id)).toBeNull();
});

it("cancela una solicitud retirada y exige una revisión nueva tras recuperar la visibilidad", async () => {
  const [owner, operator] = await Promise.all([account(), account(true)]);
  const profile = await saveOwnProfile(env, owner.userId, 0, minimum);
  await submitPortfolio(env, owner, profile.id, profile.revision);
  const { latest } = await readOwnPortfolio(env, owner);
  await Promise.all([withdrawOwnPortfolio(env, owner, profile.id), withdrawOwnPortfolio(env, owner, profile.id)]);
  await expect(submitPortfolio(env, owner, profile.id, profile.revision)).rejects.toMatchObject({ status: 409 });
  await expect(decidePortfolio(env, operator, latest!.id, "approved", "")).rejects.toMatchObject({ status: 409 });
  const state = await readOwnPortfolio(env, owner);
  expect(state.draft?.revision).toBe(profile.revision + 1);
  expect(state.history[0].status).toBe("withdrawn");
  expect(await readPublicPortfolio(env, profile.id)).toBeNull();
});

it("exige una cuenta verificada, guarda borradores privados y detecta revisiones obsoletas", async () => {
  expect((await profileRoutes.request("/me/profile", {}, env)).status).toBe(401);
  const { userId } = await account();
  const draft = await saveOwnProfile(env, userId, 0, { displayName: "Sol" });
  expect(draft).toMatchObject({ revision: 1, visibility: "private", contactAllowed: false });
  expect(await readSearchableProfile(env, draft.id)).toBeNull();
  await expect(saveOwnProfile(env, userId, 0, minimum)).rejects.toMatchObject({ status: 409 });
  await expect(
    saveOwnProfile(env, userId, 1, { expectedProfileId: draft.id, visibility: "visible" }),
  ).rejects.toMatchObject({
    status: 400,
  });
  await env.DB.prepare("UPDATE user SET emailVerified=0 WHERE id=?").bind(userId).run();
  expect(await readOwnProfile(env, userId)).toBeNull();
  await expect(saveOwnProfile(env, userId, 1, { ...minimum, expectedProfileId: draft.id })).rejects.toThrow();
});
it("normaliza filtros, preserva el orden e invalida acceso y contacto al guardar", async () => {
  const [a, b, c] = await Promise.all([account(), account(), account()]);
  const input = {
    ...minimum,
    languages: [{ code: "EN", level: "C1" }],
    timeZone: "America/Havana",
    availableFrom: "2026-12-01",
    salaryExpectation: "privado",
    links: [{ kind: "github" as const, url: "https://github.com/sol" }],
  };
  const [p, q, r] = await Promise.all([a, b, c].map((actor) => saveOwnProfile(env, actor.userId, 0, input)));
  expect(
    await env.DB.prepare("SELECT * FROM searchable_profile_fields WHERE profile_id=?").bind(p.id).first(),
  ).toMatchObject({
    primary_role: "ingeniera de datos",
    skills_json: '["sql"]',
    languages_json: '[{"code":"en","level":"c1"}]',
    time_zone: "America/Havana",
    available_from: "2026-12-01",
  });
  expect(await readProfileContactTarget(env, p.id)).toEqual(a);
  await saveOwnProfile(env, b.userId, 1, { ...input, expectedProfileId: q.id, visibility: "paused" });
  const projected = await readSearchableProfiles(env, [r.id, q.id, p.id]);
  expect(projected.map((row) => row.id)).toEqual([r.id, p.id]);
  expect(projected[0].links).toEqual([]);
  expect(JSON.stringify(projected)).not.toContain("privado");
  expect(JSON.stringify(projected)).not.toContain(a.userId);
  await saveOwnProfile(env, a.userId, 1, { ...input, expectedProfileId: p.id, contactAllowed: false });
  expect(await readProfileContactTarget(env, p.id)).toBeNull();
  expect(await readSearchableProfile(env, p.id)).toMatchObject({ contactAllowed: false });
  expect(await readSearchableProfile(env, q.id)).toBeNull();
});
it("vincula las operaciones a la sesión actual y limita el adjunto a su dueño", async () => {
  const { createAuth } = await import("../../workers/auth/auth");
  const { createExecutionContext } = await import("cloudflare:test");
  const { hashPassword } = await import("better-auth/crypto");
  const password = "Clave-local-de-prueba";
  const hash = await hashPassword(password);
  async function signIn() {
    const user = await account();
    await env.DB.prepare(
      "INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES(?,?,'credential',?,?,0,0)",
    )
      .bind(crypto.randomUUID(), user.userId, user.userId, hash)
      .run();
    const response = await createAuth(env, createExecutionContext()).handler(
      new Request(env.APP_ORIGIN + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: env.APP_ORIGIN },
        body: JSON.stringify({ email: user.email, password }),
      }),
    );
    expect(response.status).toBe(200);
    return {
      userId: user.userId,
      headers: {
        Cookie: response.headers
          .getSetCookie()
          .map((v) => v.split(";", 1)[0])
          .join("; "),
        Origin: env.APP_ORIGIN,
      },
    };
  }
  const owner = await signIn(),
    other = await signIn();
  const get = (path: string, headers: HeadersInit) => profileRoutes.request(path, { headers }, env);
  const put = async (headers: HeadersInit, revision: number) =>
    profileRoutes.request(
      "/me/profile",
      {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ...minimum, revision }),
      },
      env,
    );
  expect((await put({ ...owner.headers, Origin: "https://other.example" }, 0)).status).toBe(403);
  expect((await put({ ...owner.headers, "X-Profile-Account": "cuenta-anterior" }, 0)).status).toBe(403);
  const created = await put(owner.headers, 0);
  expect(created.status).toBe(200);
  const { profile } = await created.json<{ profile: { id: string } }>();
  expect((await put(owner.headers, 1)).status).toBe(400);
  expect((await put(owner.headers, 0)).status).toBe(409);
  for (const [method, path] of [
    ["DELETE", "/me/profile/cv"],
    ["POST", "/me/profile/removal"],
    ["PUT", "/me/profile/cv"],
  ]) {
    const res = await profileRoutes.request(
      path,
      {
        method,
        headers: { ...owner.headers, "X-Expected-Version": "0" },
        body: method === "PUT" ? "%PDF-" : undefined,
      },
      env,
    );
    expect(res.status).toBe(400);
  }
  const uploadResponse = await profileRoutes.request(
    "/me/profile/cv",
    {
      method: "PUT",
      headers: {
        ...owner.headers,
        "Content-Type": "application/pdf",
        "X-Expected-Version": "0",
        "X-Expected-Profile-Id": profile.id,
        "X-Upload-Id": crypto.randomUUID(),
        "X-File-Name": "curriculo.pdf",
      },
      body: "%PDF-1.7 adjunto",
    },
    env,
  );
  expect(uploadResponse.status).toBe(200);
  expect(await uploadResponse.json()).not.toHaveProperty("objectKey");
  const downloaded = await get("/me/profile/cv", owner.headers);
  expect(downloaded.headers.get("Cache-Control")).toBe("private, no-store");
  expect(downloaded.headers.get("Content-Disposition")).toContain("attachment");
  expect(await downloaded.text()).toBe("%PDF-1.7 adjunto");
  expect((await get("/me/profile/cv", other.headers)).status).toBe(404);
  expect((await get("/admin/profiles/removals", owner.headers)).status).toBe(403);
  await env.DB.prepare("UPDATE user SET emailVerified=0 WHERE id=?").bind(owner.userId).run();
  expect((await get("/me/profile", owner.headers)).status).toBe(401);
  expect((await get("/me/profile/cv", owner.headers)).status).toBe(401);
});
it("solo proyecta enlaces y proyectos autorizados y devuelve un error de campo para una URL inválida", async () => {
  const { userId } = await account();
  const link = { kind: "website" as const, url: "https://example.test" };
  const project = {
    id: crypto.randomUUID(),
    name: "Caso",
    url: "https://example.test/proyecto",
    contribution: "Diseño",
    technologies: ["SQL"],
    outcome: "Lanzamiento",
  };
  const p = await saveOwnProfile(env, userId, 0, { ...minimum, links: [link], projects: [project] });
  expect(await readSearchableProfile(env, p.id)).toMatchObject({ links: [], projects: [] });
  await saveOwnProfile(env, userId, 1, {
    expectedProfileId: p.id,
    ...minimum,
    shareProjects: true,
    shareLinks: true,
    links: [link],
    projects: [project],
  });
  expect(await readSearchableProfile(env, p.id)).toMatchObject({ links: [link], projects: [project] });
  await expect(
    saveOwnProfile(env, userId, 2, {
      ...minimum,
      expectedProfileId: p.id,
      links: [{ ...link, url: "malformada" }],
    }),
  ).rejects.toMatchObject({ status: 400 });
  await env.DB.prepare("UPDATE user SET status='suspended' WHERE id=?").bind(userId).run();
  expect(await readSearchableProfile(env, p.id)).toBeNull();
  expect(await readProfileContactTarget(env, p.id)).toBeNull();
});
it("registra una sola vez que se alcanzó el mínimo, sin copiar los campos en auditoría", async () => {
  const { userId } = await account();
  const p = await saveOwnProfile(env, userId, 0, { displayName: "Sol" });
  await saveOwnProfile(env, userId, 1, { ...minimum, expectedProfileId: p.id });
  await saveOwnProfile(env, userId, 2, { ...minimum, expectedProfileId: p.id });
  const events = await env.DB.prepare("SELECT action FROM audit_event WHERE entity_id=?")
    .bind(p.id)
    .all<{ action: string }>();
  expect(events.results.filter((e) => e.action === "profile.minimum_reached")).toHaveLength(1);
  expect(JSON.stringify(events.results)).not.toContain("Sol");
});
