import { z } from "zod";
import { isOperator, type Actor } from "../../auth/actor.ts";
import { activeOwner, conflict, forbidden, invalid, missing, requireProfileId, type ProfileFields } from "./model.ts";

export type PortfolioSnapshot = Pick<ProfileFields, "displayName" | "primaryRole" | "skills" | "projects" | "links">;
export type PortfolioReviewStatus = "pending" | "approved" | "changes_requested" | "rejected" | "withdrawn" | "superseded";

export type Review = {
  id: string;
  profileId: string;
  revision: number;
  status: PortfolioReviewStatus;
  snapshot: PortfolioSnapshot;
  submittedAt: string;
  decidedAt: string | null;
  reason: string | null;
  reviewedBy: string | null;
};

export type Publication = {
  reviewId: string;
  profileId: string;
  snapshot: PortfolioSnapshot;
  publishedAt: string;
};

type SnapshotRow<T> = Omit<T, "snapshot"> & { snapshot_json: string };
function withSnapshot<T>(row: SnapshotRow<T>): T {
  const { snapshot_json, ...rest } = row;
  return { ...rest, snapshot: JSON.parse(snapshot_json) } as T;
}

const reviewStatus = "CASE WHEN withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE status END";
const reviewSummary = `id, ${reviewStatus} AS status, submitted_at AS submittedAt,
  COALESCE(withdrawn_at, decided_at) AS decidedAt, COALESCE(withdrawal_reason, reason) AS reason`;
const reviewColumns = `${reviewSummary}, profile_id AS profileId, profile_revision AS revision, snapshot_json, reviewed_by AS reviewedBy`;
const publicationColumns = "pc.review_id AS reviewId, pc.profile_id AS profileId, pc.snapshot_json, pc.published_at AS publishedAt";
const publishedSource = "FROM portfolio_publication pc JOIN searchable_profile_fields s ON s.profile_id=pc.profile_id";

const snapshot = `json_object(
  'displayName', json_extract(data_json, '$.displayName'),
  'primaryRole', json_extract(data_json, '$.primaryRole'),
  'skills', json(json_extract(data_json, '$.skills')),
  'projects', json(CASE WHEN json_extract(data_json, '$.shareProjects')=1 THEN json_extract(data_json, '$.projects') ELSE '[]' END),
  'links', json(CASE WHEN json_extract(data_json, '$.shareLinks')=1 THEN json_extract(data_json, '$.links') ELSE '[]' END)
)`;

const operatorActive = `EXISTS (SELECT 1 FROM platform_operator op JOIN user u ON u.id=op.user_id
  WHERE op.user_id=? AND u.emailVerified=1 AND u.status='active')`;
const queueStatuses = new Set(["pending", "approved", "changes_requested", "rejected", "withdrawn", "superseded", "all"]);
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

async function requireOperator(env: Env, actor: Actor) {
  if (!(await isOperator(env, actor))) throw forbidden();
}

function auditChange(env: Env, actor: Actor, id: string, action: string, at: string) {
  return env.DB.prepare(`INSERT INTO audit_event(id, actor_id, action, entity_type, entity_id, at)
    SELECT ?,?,?,'portfolio_review',?,? WHERE changes()=1`).bind(crypto.randomUUID(), actor.userId, action, id, at);
}

function currentPublication(env: Env, profileId: string) {
  return env.DB.prepare(`SELECT ${publicationColumns} ${publishedSource} WHERE pc.profile_id=?`).bind(profileId);
}

export async function readOwnPortfolio(env: Env, actor: Actor) {
  type Draft = { profileId: string; revision: number; snapshot: PortfolioSnapshot; eligible: boolean };
  const [drafts, reviews, publications, history] = await env.DB.batch([
    env.DB.prepare(`SELECT id AS profileId, revision, (visibility='visible') AS eligible, ${snapshot} AS snapshot_json
      FROM professional_profile WHERE user_id=? AND removal_id IS NULL AND ${activeOwner}`).bind(actor.userId),
    env.DB.prepare(`SELECT ${reviewColumns} FROM portfolio_review
      WHERE profile_id=(SELECT id FROM professional_profile WHERE user_id=? AND removal_id IS NULL AND ${activeOwner})
      ORDER BY (status='pending') DESC, submitted_at DESC, id DESC LIMIT 1`).bind(actor.userId),
    env.DB.prepare(`SELECT ${publicationColumns} ${publishedSource}
      WHERE pc.profile_id=(SELECT id FROM professional_profile WHERE user_id=?)`).bind(actor.userId),
    env.DB.prepare(`SELECT ${reviewSummary} FROM portfolio_review WHERE profile_id=(
      SELECT id FROM professional_profile WHERE user_id=? AND removal_id IS NULL AND ${activeOwner})
      ORDER BY submitted_at DESC, id DESC LIMIT 25`).bind(actor.userId),
  ]);
  const draft = drafts.results[0] as SnapshotRow<Draft> | undefined;
  const latest = reviews.results[0] as SnapshotRow<Review> | undefined;
  const published = publications.results[0] as SnapshotRow<Publication> | undefined;
  return {
    draft: draft ? { ...withSnapshot<Draft>(draft), eligible: Boolean(draft.eligible) } : null,
    latest: latest ? withSnapshot<Review>(latest) : null,
    published: published ? withSnapshot<Publication>(published) : null,
    history: history.results as Pick<Review, "id" | "status" | "submittedAt" | "decidedAt" | "reason">[],
  };
}

export async function submitPortfolio(env: Env, actor: Actor, profileId: string, revision: number) {
  requireProfileId(profileId);
  if (!Number.isSafeInteger(revision) || revision < 1) throw invalid("Guarda tu perfil antes de enviarlo a revisión.");
  const id = crypto.randomUUID(), at = new Date().toISOString();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO portfolio_review(id, profile_id, profile_revision, snapshot_json, submitted_at)
      SELECT ?,id,revision,${snapshot},? FROM professional_profile
      WHERE id=? AND user_id=? AND revision=? AND visibility='visible' AND removal_id IS NULL AND ${activeOwner}
      AND NOT EXISTS(SELECT 1 FROM portfolio_publication pc WHERE pc.profile_id=professional_profile.id AND pc.snapshot_json=${snapshot})
      ON CONFLICT DO NOTHING`).bind(id, at, profileId, actor.userId, revision),
    auditChange(env, actor, id, "portfolio.submitted", at),
  ]);
  if (inserted.meta.changes) return;
  const state = await readOwnPortfolio(env, actor);
  if (state.draft?.profileId !== profileId) throw missing();
  if (!state.draft.eligible) throw invalid("Activa la visibilidad del perfil antes de enviar el portafolio.");
  if (state.draft.revision !== revision) throw conflict();
  if (state.latest?.status === "pending") return;
  throw invalid("Esta versión del portafolio ya está publicada.");
}

export async function listPortfolioReviews(env: Env, actor: Actor, options: {
  status: string; search: string; cursor?: string;
}) {
  await requireOperator(env, actor);
  const status = options.status || "pending";
  if (!queueStatuses.has(status)) throw invalid("Selecciona un estado de revisión válido.");
  const search = options.search.trim().slice(0, 120);
  const cursor = cursorSchema.safeParse(options.cursor?.split("~"));
  if (options.cursor && !cursor.success) throw invalid("Vuelve a la primera página.");
  const [before, beforeId] = cursor.success ? cursor.data : [null, null];
  const size = 25;
  const { results } = await env.DB.prepare(`SELECT * FROM (SELECT ${reviewColumns} FROM portfolio_review)
    WHERE (?1='all' OR status=?1) AND instr(lower(json_extract(snapshot_json, '$.displayName')), lower(?2))>0
    AND (?3 IS NULL OR (submittedAt,id)<(?3,?4))
    ORDER BY submittedAt DESC, id DESC LIMIT ?5`)
    .bind(status, search, before, beforeId, size + 1).all<SnapshotRow<Review>>();
  const items = results.slice(0, size).map(withSnapshot<Review>);
  const last = items.at(-1);
  return { items, nextCursor: results.length > size && last ? `${last.submittedAt}~${last.id}` : null };
}

export async function readPortfolioReview(env: Env, actor: Actor, id: string) {
  await requireOperator(env, actor);
  const row = await env.DB.prepare(`SELECT ${reviewColumns} FROM portfolio_review WHERE id=?`)
    .bind(id).first<SnapshotRow<Review>>();
  if (!row) throw missing();
  const published = await currentPublication(env, row.profileId).first<SnapshotRow<Publication>>();
  return { review: withSnapshot<Review>(row), published: published ? withSnapshot<Publication>(published) : null };
}

function reviewReason(reason: string, required: boolean) {
  const text = reason.trim();
  if (text.length > 1200 || (required && !text)) throw invalid("Escribe un motivo de hasta 1200 caracteres.");
  return text || null;
}

export async function decidePortfolio(env: Env, actor: Actor, id: string, decision: string, reason: string) {
  if (decision !== "approved" && decision !== "changes_requested" && decision !== "rejected")
    throw invalid("Selecciona una decisión de revisión.");
  const { review } = await readPortfolioReview(env, actor, id);
  if (review.status !== "pending") throw conflict();
  const note = reviewReason(reason, decision !== "approved");
  if (decision === "approved" && review.snapshot.projects.some(p => !p.contribution.trim()))
    throw invalid("Cada proyecto compartido debe describir la contribución de la persona.");
  const at = new Date().toISOString();
  const [updated] = await env.DB.batch([
    env.DB.prepare(`UPDATE portfolio_review SET status=?, decided_at=?, reviewed_by=?, reason=?
      WHERE id=? AND status='pending' AND ${operatorActive}
      AND EXISTS (SELECT 1 FROM professional_profile WHERE id=portfolio_review.profile_id AND visibility='visible'
        AND removal_id IS NULL AND ${activeOwner} AND ${snapshot}=portfolio_review.snapshot_json)`)
      .bind(decision, at, actor.userId, note, id, actor.userId),
    auditChange(env, actor, id, `portfolio.${decision}`, at),
    ...(decision === "approved" ? [
      env.DB.prepare(`INSERT INTO portfolio_publication(profile_id, review_id, snapshot_json, published_at)
        SELECT profile_id,id,snapshot_json,? FROM portfolio_review WHERE id=? AND changes()=1
        ON CONFLICT(profile_id) DO UPDATE SET review_id=excluded.review_id,
          snapshot_json=excluded.snapshot_json, published_at=excluded.published_at`).bind(at, id),
      env.DB.prepare(`UPDATE professional_profile SET public_portfolio_at=?
        WHERE id=(SELECT profile_id FROM portfolio_publication WHERE review_id=?) AND changes()=1`).bind(at, id),
    ] : []),
  ]);
  if (!updated.meta.changes) throw conflict();
}

// Only remove approved items. Restoring consent can never restore content removed from this projection.
function permittedItems(key: "projects" | "links", identity: "id" | "kind", flag: "shareProjects" | "shareLinks") {
  return `json(CASE WHEN json_extract(p.data_json, '$.${flag}')=1 THEN (
    SELECT json_group_array(json(item.value)) FROM json_each(portfolio_publication.snapshot_json, '$.${key}') item
    WHERE EXISTS (SELECT 1 FROM json_each(p.data_json, '$.${key}') allowed
      WHERE json_extract(allowed.value, '$.${identity}')=json_extract(item.value, '$.${identity}'))
  ) ELSE '[]' END)`;
}

export function portfolioAfterSave(env: Env, ownerId: string, nonce: string, withdraw: boolean, at: string) {
  const written = "p.user_id=? AND p.mutation_id=?";
  if (withdraw) return [
    env.DB.prepare(`UPDATE portfolio_review SET status='withdrawn', decided_at=?
      WHERE status='pending' AND profile_id=(SELECT p.id FROM professional_profile p WHERE ${written})`).bind(at, ownerId, nonce),
    env.DB.prepare(`UPDATE portfolio_review SET withdrawn_at=?
      WHERE id=(SELECT pc.review_id FROM portfolio_publication pc JOIN professional_profile p ON p.id=pc.profile_id WHERE ${written})`).bind(at, ownerId, nonce),
    env.DB.prepare(`DELETE FROM portfolio_publication
      WHERE profile_id=(SELECT p.id FROM professional_profile p WHERE ${written})`).bind(ownerId, nonce),
  ];
  return [
    env.DB.prepare(`UPDATE portfolio_review SET status='superseded', decided_at=?
      WHERE status='pending' AND EXISTS(SELECT 1 FROM professional_profile p
        WHERE p.id=portfolio_review.profile_id AND ${written} AND ${snapshot}<>portfolio_review.snapshot_json)`).bind(at, ownerId, nonce),
    env.DB.prepare(`UPDATE portfolio_publication SET snapshot_json=(SELECT json_set(portfolio_publication.snapshot_json,
      '$.projects', ${permittedItems("projects", "id", "shareProjects")}, '$.links', ${permittedItems("links", "kind", "shareLinks")})
      FROM professional_profile p WHERE p.id=portfolio_publication.profile_id)
      WHERE profile_id=(SELECT p.id FROM professional_profile p WHERE ${written})`).bind(ownerId, nonce),
  ];
}

export async function withdrawOwnPortfolio(env: Env, actor: Actor, profileId: string) {
  requireProfileId(profileId);
  const at = new Date().toISOString(), nonce = crypto.randomUUID();
  const [owned] = await env.DB.batch([
    env.DB.prepare(`UPDATE professional_profile SET public_portfolio_at=NULL, mutation_id=?, revision=revision+1, updated_at=?
      WHERE id=? AND user_id=? AND removal_id IS NULL AND ${activeOwner}
      AND (EXISTS(SELECT 1 FROM portfolio_publication WHERE profile_id=professional_profile.id)
        OR EXISTS(SELECT 1 FROM portfolio_review WHERE profile_id=professional_profile.id AND status='pending'))`)
      .bind(nonce, at, profileId, actor.userId),
    env.DB.prepare(`INSERT INTO audit_event(id, actor_id, action, entity_type, entity_id, at)
      SELECT ?,?,'portfolio.withdrawn','profile',?,? WHERE changes()=1`).bind(crypto.randomUUID(), actor.userId, profileId, at),
    ...portfolioAfterSave(env, actor.userId, nonce, true, at),
  ]);
  if (!owned.meta.changes && (await readOwnPortfolio(env, actor)).draft?.profileId !== profileId) throw missing();
}

export async function withdrawReviewedPortfolio(env: Env, actor: Actor, id: string, reason: string) {
  const { review, published } = await readPortfolioReview(env, actor, id);
  if (published?.reviewId !== id) throw conflict();
  const at = new Date().toISOString(), note = reviewReason(reason, true);
  const [updated] = await env.DB.batch([
    env.DB.prepare(`UPDATE portfolio_review SET withdrawn_at=?, withdrawal_reason=?
      WHERE id=? AND withdrawn_at IS NULL AND ${operatorActive}
      AND EXISTS (SELECT 1 FROM portfolio_publication WHERE review_id=portfolio_review.id)`).bind(at, note, id, actor.userId),
    auditChange(env, actor, id, "portfolio.withdrawn", at),
    env.DB.prepare("DELETE FROM portfolio_publication WHERE review_id=? AND changes()=1").bind(id),
    env.DB.prepare("UPDATE professional_profile SET public_portfolio_at=NULL WHERE id=? AND changes()=1").bind(review.profileId),
    env.DB.prepare(`UPDATE portfolio_review SET status='withdrawn', decided_at=?, reason=?, reviewed_by=?
      WHERE profile_id=? AND status='pending' AND changes()=1`).bind(at, note, actor.userId, review.profileId),
  ]);
  if (!updated.meta.changes) throw conflict();
}
