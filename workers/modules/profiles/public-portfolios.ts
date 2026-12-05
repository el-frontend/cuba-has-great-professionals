import { z } from "zod";
import type { PortfolioSnapshot } from "./portfolio-review.ts";

const publicProfiles = `FROM portfolio_publication p JOIN searchable_profile_fields s ON s.profile_id=p.profile_id`;
type PublicRow = { id: string; snapshot_json: string; publishedAt: string };
export type PublicPortfolio = PortfolioSnapshot & { id: string; publishedAt: string };

type PublicCardRow = Pick<PublicPortfolio, "id" | "publishedAt" | "displayName" | "primaryRole"> & {
  skillsJson: string;
  projectName: string | null;
};
export type PublicPortfolioCard = Omit<PublicCardRow, "skillsJson"> & { skills: string[] };

const selection = "SELECT p.profile_id AS id, p.snapshot_json, p.published_at AS publishedAt";
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);
const publicId = z.uuid();
const skillAliases = new Map([
  ["full stack", ["full-stack", "fullstack"]],
  ["backend", ["back-end"]],
  ["next.js", ["nextjs", "next"]],
]);

export async function listPublicPortfolioIds(env: Env, limit: number) {
  const { results } = await env.DB.prepare(`SELECT p.profile_id AS id ${publicProfiles} ORDER BY p.profile_id LIMIT ?`)
    .bind(limit).all<{ id: string }>();
  return results.map(({ id }) => id);
}

export async function countPublicPortfolios(env: Env) {
  return await env.DB.prepare(`SELECT COUNT(*) AS count ${publicProfiles}`).first<number>("count") ?? 0;
}

export async function listPublicPortfolios(env: Env, limit: number, cursor?: string | null, skill?: string) {
  const before = cursorSchema.safeParse(cursor?.split("~"));
  const conditions: string[] = [];
  const params: string[] = [];
  if (before.success) {
    conditions.push("(p.published_at, p.profile_id) < (?, ?)");
    params.push(...before.data);
  }
  if (skill) {
    const aliases = skillAliases.get(skill.toLowerCase()) ?? [];
    conditions.push(`(EXISTS (
      SELECT 1 FROM json_each(p.snapshot_json, '$.skills') AS skill
      WHERE skill.value COLLATE NOCASE IN (SELECT value FROM json_each(?))
    ) OR instr(lower(json_extract(p.snapshot_json, '$.primaryRole')), lower(?)) > 0)`);
    params.push(JSON.stringify([skill, ...aliases]), skill);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await env.DB.prepare(
    `SELECT p.profile_id AS id, p.published_at AS publishedAt,
       json_extract(p.snapshot_json, '$.displayName') AS displayName,
       json_extract(p.snapshot_json, '$.primaryRole') AS primaryRole,
       json_extract(p.snapshot_json, '$.skills') AS skillsJson,
       json_extract(p.snapshot_json, '$.projects[0].name') AS projectName
     ${publicProfiles} ${where}
     ORDER BY p.published_at DESC, p.profile_id DESC LIMIT ?`,
  ).bind(...params, limit + 1).all<PublicCardRow>();
  const items: PublicPortfolioCard[] = results.slice(0, limit).map(({ skillsJson, ...row }) => ({
    ...row,
    skills: (JSON.parse(skillsJson) as string[]).slice(0, 4),
  }));
  const last = items.at(-1);
  return {
    items,
    validCursor: before.success,
    nextCursor: last && results.length > limit ? `${last.publishedAt}~${last.id}` : null,
  };
}

export async function readPublicPortfolio(env: Env, id: string) {
  if (!publicId.safeParse(id).success) return null;
  const row = await env.DB.prepare(`${selection} ${publicProfiles} WHERE p.profile_id = ?`)
    .bind(id).first<PublicRow>();
  if (!row) return null;
  const { snapshot_json, ...metadata } = row;
  return { ...metadata, ...JSON.parse(snapshot_json) as PortfolioSnapshot };
}

type PublicActivity = { profiles: number; companies: number; interviews: number; hires: number };

export async function readPublicActivity(env: Env): Promise<PublicActivity> {
  const counts = await env.DB.prepare(`
    SELECT
      (SELECT COUNT(*) ${publicProfiles}) AS profiles,
      (SELECT COUNT(*) FROM organization WHERE status = 'verified') AS companies,
      (SELECT COUNT(*) FROM evaluation_interview WHERE status = 'completed') AS interviews,
      (SELECT COUNT(*) FROM evaluation_outcome WHERE outcome = 'hired') AS hires
  `).first<PublicActivity>();
  if (!counts) throw new Error("No se pudieron leer los conteos públicos");
  return counts;
}
