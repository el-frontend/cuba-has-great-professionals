import { EditorialResult } from "../../components/editorial/cards";
import { useState } from "react";
import { data, Form, redirect, useLocation, useNavigation } from "react-router";
import { Button, ButtonLink, Card, EmptyState, FormSelect, Notice, SelectField, TextAreaField, TextField } from "../../components/ui";
import { invalid, ProfileError } from "../../../workers/modules/profiles/model";
import { decidePortfolio, listPortfolioReviews, readPortfolioReview, withdrawReviewedPortfolio } from "../../../workers/modules/profiles/portfolio-review";
import type { Route } from "./+types/portfolio-review";
import { ProfilePage } from "./layout";
import { PortfolioContent, portfolioStatusLabels } from "./portfolio-content";
import { formError, privateHeaders, profileContext, profileForm } from "./shared.server";

const base = "/admin/portafolios";
const statuses = [
  ...Object.entries(portfolioStatusLabels).map(([value, label]) => ({ value, label })),
  { value: "all", label: "Todos" },
];

export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args, true);
  try {
    if (args.params.requestId) {
      return { kind: "detail" as const, ...await readPortfolioReview(env, actor, args.params.requestId) };
    }
    const params = new URL(args.request.url).searchParams;
    const filters = { status: params.get("status") || "pending", search: params.get("q") ?? "" };
    const { items, nextCursor } = await listPortfolioReviews(env, actor, { ...filters, cursor: params.get("cursor") ?? undefined });
    return {
      kind: "queue" as const, filters, nextCursor,
      items: items.map(({ id, snapshot, status, submittedAt }) => ({
        id, status, submittedAt, displayName: snapshot.displayName, primaryRole: snapshot.primaryRole,
      })),
    };
  } catch (error) {
    if (error instanceof ProfileError) throw data(error.message, { status: error.status, headers: privateHeaders });
    throw error;
  }
}

export async function action(args: Route.ActionArgs) {
  const { env, actor } = await profileContext(args, true);
  try {
    const form = await profileForm(args.request);
    const id = args.params.requestId;
    if (!id) throw invalid("Abre una solicitud para tomar una decisión.");
    const intent = String(form.get("intent") ?? "");
    const reason = String(form.get("reason") ?? "");
    if (intent === "withdraw") await withdrawReviewedPortfolio(env, actor, id, reason);
    else await decidePortfolio(env, actor, id, intent, reason);
    return redirect(`${base}/${id}${new URL(args.request.url).search}`, { status: 303, headers: privateHeaders });
  } catch (error) {
    return formError(error);
  }
}

export const headers = () => privateHeaders;

const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });
const formatDate = (date: string) => dateFormat.format(new Date(date));
const decisionOptions = [
  { value: "approved", label: "Aprobar y publicar" },
  { value: "changes_requested", label: "Solicitar cambios" },
  { value: "rejected", label: "Rechazar" },
];

function DecisionForm({ busy }: { busy: boolean }) {
  const [selected, select] = useState<string | null>("approved");
  const needsReason = selected === "changes_requested" || selected === "rejected";
  return <Form method="post" aria-label="Decisión de publicación" className="editorial-panel editorial-stack">
    <h2>Decisión de publicación</h2>
    <SelectField label="Decisión" name="intent" value={selected} onChange={select} options={decisionOptions} required />
    <TextAreaField label="Motivo de revisión" name="reason" maxLength={1200} required={needsReason}
      description="Obligatorio si solicitas cambios o rechazas la publicación." />
    <div className="profile-actions">
      <Button type="submit" disabled={busy}>{decisionOptions.find(({ value }) => value === selected)?.label ?? "Confirmar decisión"}</Button>
    </div>
  </Form>;
}

export default function PortfolioReview({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  const { search } = useLocation();
  if (loaderData.kind === "queue") {
    const { filters, items, nextCursor } = loaderData;
    const next = nextCursor && new URLSearchParams({ status: filters.status, q: filters.search, cursor: nextCursor });
    return <ProfilePage title="Portafolios" admin
      intro="Revisa primeras publicaciones y actualizaciones antes de que aparezcan en el sitio público.">
      <Card as="section" className="editorial-panel" aria-labelledby="portfolio-queue">
        <h2 id="portfolio-queue">Solicitudes de publicación</h2>
        <search>
          <Form action={base} method="get" className="editorial-filter" aria-label="Filtrar solicitudes de portafolio" key={JSON.stringify(filters)}>
            <TextField label="Nombre profesional" name="q" type="search" maxLength={120} defaultValue={filters.search} />
            <FormSelect label="Estado" name="status" initialValue={filters.status} options={statuses} />
            <Button type="submit">Buscar solicitudes</Button>
          </Form>
        </search>
        {items.length ? <ul className="editorial-results">{items.map(review =>
          <EditorialResult key={review.id} label={review.displayName} to={`${base}/${review.id}${search}`}
            description={`${review.primaryRole} · ${formatDate(review.submittedAt)}`}
            status={portfolioStatusLabels[review.status]} tone={review.status === "approved" ? "success" : "muted"} />)}
        </ul> : <EmptyState title="Sin solicitudes" description="No hay solicitudes que coincidan con estos filtros." />}
        {next && <p><ButtonLink to={`${base}?${next}`}>Ver más solicitudes</ButtonLink></p>}
      </Card>
    </ProfilePage>;
  }

  const { review, published } = loaderData;
  const comparing = published && published.reviewId !== review.id;
  return <ProfilePage title={review.snapshot.displayName} admin parent={{ label: "Portafolios", to: base + search }}
    intro={`Solicitud #${review.id.slice(0, 8)} · ${comparing ? "Actualización" : "Portafolio"} · Enviada el ${formatDate(review.submittedAt)}`}>
    {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
    <div className="editorial-columns">
      <section className="editorial-panel" aria-labelledby="portfolio-versions">
        <h2 id="portfolio-versions">Versiones del portafolio</h2>
        <div className={comparing ? "portfolio-review-compare" : undefined}>
          <PortfolioContent title="Versión enviada" snapshot={review.snapshot} />
          {comparing && <PortfolioContent title="Publicación actual" snapshot={published.snapshot} />}
        </div>
      </section>
      <aside className="editorial-stack" aria-label="Detalles y decisión">
        <Card as="section" className="editorial-panel" aria-labelledby="portfolio-review-details">
          <h2 id="portfolio-review-details">Solicitud</h2>
          <dl className="editorial-summary">
            <div><dt>Estado</dt><dd role="status">{portfolioStatusLabels[review.status]}</dd></div>
            <div><dt>Enviada el</dt><dd><time dateTime={review.submittedAt}>{formatDate(review.submittedAt)}</time></dd></div>
            <div><dt>Titular</dt><dd>{review.snapshot.displayName}</dd></div>
            {review.reason && <div><dt>Motivo</dt><dd>{review.reason}</dd></div>}
          </dl>
        </Card>
        {review.status === "pending" && <DecisionForm key={review.id} busy={busy} />}
        {published?.reviewId === review.id && (
          <Form method="post" aria-label="Retirar publicación" className="editorial-panel editorial-stack">
            <h2>Retirar publicación</h2>
            <TextAreaField label="Motivo del retiro" name="reason" required maxLength={1200} />
            <div className="profile-actions"><Button type="submit" name="intent" value="withdraw" variant="secondary" disabled={busy}>Retirar publicación</Button></div>
          </Form>
        )}
      </aside>
    </div>
  </ProfilePage>;
}
