import { Form, redirect, useNavigation } from "react-router";
import { Badge, Button, ButtonLink, EmptyState, Notice } from "../../components/ui";
import { invalid } from "../../../workers/modules/profiles/model";
import { readOwnPortfolio, submitPortfolio, withdrawOwnPortfolio } from "../../../workers/modules/profiles/portfolio-review";
import type { Route } from "./+types/portfolio";
import { ProfilePage } from "./layout";
import { PortfolioContent, portfolioStatusLabels } from "./portfolio-content";
import { formError, privateHeaders, profileContext } from "./shared.server";

export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args);
  const { draft, latest, published, history } = await readOwnPortfolio(env, actor);
  return {
    draft, published, history,
    latest: latest && { status: latest.status, submittedAt: latest.submittedAt, reason: latest.reason },
  };
}

export async function action(args: Route.ActionArgs) {
  const { env, actor } = await profileContext(args);
  try {
    const form = await args.request.formData();
    const profileId = String(form.get("profileId") ?? "");
    switch (form.get("intent")) {
      case "submit":
        if (form.get("consent") !== "yes") throw invalid("Confirma los datos que quieres publicar.");
        await submitPortfolio(env, actor, profileId, Number(form.get("revision")));
        break;
      case "withdraw":
        await withdrawOwnPortfolio(env, actor, profileId);
        break;
      default:
        throw invalid("Selecciona una acción para tu portafolio.");
    }
    return redirect("/perfil/portafolio", { status: 303, headers: privateHeaders });
  } catch (error) {
    return formError(error);
  }
}

export const headers = () => privateHeaders;

export default function Portfolio({ loaderData: { draft, latest, published, history }, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  const sameVersion = Boolean(draft && published && JSON.stringify(draft.snapshot) === JSON.stringify(published.snapshot));
  const pending = latest?.status === "pending";
  return <ProfilePage title="Mi portafolio"
    intro="Revisa qué se verá en la web y sigue el estado de tus versiones."
    actions={draft && <ButtonLink to="/perfil">Editar perfil y proyectos</ButtonLink>}>
    {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
    {!draft ? <EmptyState title="Prepara tu primer portafolio"
      description="Guarda tu perfil y añade los proyectos que quieres compartir."
      action={<ButtonLink to="/perfil" variant="primary">Editar perfil</ButtonLink>} /> : (
      <div className="editorial-columns">
        <div className="editorial-stack">
          {published && <div className="portfolio-current">
            <strong>Tienes una versión publicada</strong>
            <p>{pending ? "La versión actual sigue visible mientras revisamos tu actualización."
              : "La versión actual sigue visible mientras preparas una actualización."}</p>
            <ButtonLink to={`/portafolios/${published.profileId}`}>Ver mi portafolio público</ButtonLink>
          </div>}
          <PortfolioContent title="Vista previa pública" snapshot={draft.snapshot} />
          {draft.eligible && !pending && !sameVersion && (
            <Form method="post" aria-label="Enviar portafolio a revisión" className="editorial-panel">
              <h2>{published ? "Enviar actualización" : "Enviar a revisión"}</h2>
              <input type="hidden" name="intent" value="submit" />
              <input type="hidden" name="profileId" value={draft.profileId} />
              <input type="hidden" name="revision" value={draft.revision} />
              <label className="check"><input type="checkbox" name="consent" value="yes" required />
                Autorizo la publicación de los datos de esta vista previa cuando se aprueben.
              </label>
              <Button type="submit" disabled={busy}>Enviar a revisión</Button>
            </Form>
          )}
        </div>
        <aside className="editorial-stack" aria-label="Estado e historial">
          <section className="editorial-panel">
            <h2>Estado del portafolio</h2>
            <dl className="editorial-summary">
              <div><dt>Publicación actual</dt><dd><Badge tone={published ? "success" : "muted"}>{published ? "Publicada" : "Sin publicar"}</Badge></dd></div>
              <div><dt>Última solicitud</dt><dd role="status"><Badge tone={pending ? "muted" : "neutral"}>
                {latest ? portfolioStatusLabels[latest.status] : "Borrador"}
              </Badge></dd></div>
              {latest && <div><dt>Enviada el</dt><dd><time dateTime={latest.submittedAt}>{latest.submittedAt.slice(0, 10)}</time></dd></div>}
              {latest?.reason && <div><dt>Motivo de la decisión</dt><dd>{latest.reason}</dd></div>}
            </dl>
            {!draft.eligible && <p>Activa la visibilidad del perfil para enviar tu portafolio a revisión.</p>}
            {pending && <p>El equipo de Talento revisará la versión enviada. Si editas el contenido público, podrás enviar una nueva versión.</p>}
          </section>
          {history.length > 0 && <details className="editorial-panel">
            <summary>Historial reciente</summary>
            <ol>{history.map(item => (
              <li key={item.id}>
                {portfolioStatusLabels[item.status]} · {item.decidedAt?.slice(0, 10) ?? item.submittedAt.slice(0, 10)}
                {item.reason && <p>{item.reason}</p>}
              </li>
            ))}</ol>
          </details>}
          {(published || pending) && (
            <Form method="post" aria-label="Retirar portafolio" className="editorial-panel">
              <input type="hidden" name="intent" value="withdraw" />
              <input type="hidden" name="profileId" value={draft.profileId} />
              <p>{published && pending ? "El retiro oculta tu publicación y cancela la revisión pendiente."
                : published ? "Tu ficha pública dejará de estar visible de inmediato."
                  : "Puedes cancelar esta revisión y enviar otra versión más adelante."}</p>
              <Button type="submit" variant="secondary" disabled={busy}>
                {published ? "Retirar portafolio público" : "Cancelar solicitud"}
              </Button>
            </Form>
          )}
        </aside>
      </div>
    )}
  </ProfilePage>;
}
