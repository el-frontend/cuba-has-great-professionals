import { Link } from "react-router";
import { previewOwnProfile, readOwnProfile } from "../../../workers/modules/profiles/profiles";
import { profileContext, privateHeaders } from "./shared.server";
import { ProfilePage } from "./layout";
import { links, levels, modalities } from "./editor-fields";
import type { Route } from "./+types/preview";
export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args);
  const own = await readOwnProfile(env, actor.userId);
  return { visibility: own?.visibility, profile: own ? await previewOwnProfile(env, actor.userId) : null };
}
export function headers() {
  return privateHeaders;
}
export default function Preview({ loaderData: { profile: p, visibility } }: Route.ComponentProps) {
  return (
    <ProfilePage title="Vista previa">
      {p ? (
        <>
          <p className="profile-status">
            {visibility === "visible"
              ? "Tu perfil es visible para empresas verificadas."
              : visibility === "paused"
                ? "La visibilidad está en pausa."
                : "Tu perfil es privado."}
          </p>
          <article>
            <header>
              <h2>{p.displayName || "Nombre pendiente"}</h2>
              <p>
                {p.primaryRole || "Rol pendiente"}
                {p.level && " · " + levels[p.level]}
              </p>
            </header>
            <dl>
              <dt>Habilidades</dt>
              <dd>{p.skills.join(", ") || "Sin indicar"}</dd>
              <dt>Idiomas</dt>
              <dd>
                {p.languages.map((l) => l.code.toUpperCase() + " · " + l.level).join(", ") || "Sin indicar"}
              </dd>
              <dt>Disponible desde</dt>
              <dd>{p.availableFrom ?? "Sin indicar"}</dd>
              <dt>Zona horaria</dt>
              <dd>{p.timeZone ?? "Sin indicar"}</dd>
              <dt>Modalidades</dt>
              <dd>{p.modalities.map((m) => modalities[m]).join(", ") || "Sin indicar"}</dd>
              <dt>Contacto</dt>
              <dd>{p.contactAllowed ? "Permitido al publicar" : "Desactivado"}</dd>
            </dl>
            {!!p.links.length && (
              <section className="profile-section">
                <h2>Enlaces</h2>
                <ul>
                  {p.links.map((l) => (
                    <li key={l.kind}>
                      <a href={l.url} rel="noreferrer">
                        {links[l.kind]}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!!p.projects.length && (
              <section className="profile-section">
                <h2>Proyectos</h2>
                {p.projects.map((pr) => (
                  <div className="profile-card" key={pr.id}>
                    <h3>
                      <a href={pr.url} rel="noreferrer">
                        {pr.name}
                      </a>
                    </h3>
                    <p>{pr.contribution}</p>
                    <p>{pr.technologies.join(", ")}</p>
                    <p>{pr.outcome}</p>
                  </div>
                ))}
              </section>
            )}
            {!!p.evidence.length && (
              <section className="profile-section">
                <h2>Datos comprobados</h2>
                {p.evidence.map((e, i) => (
                  <div key={i}>
                    <strong>
                      {p.projects.find((project) => e.field === "projects." + project.id)?.name ?? e.value}
                    </strong>
                    <p>
                      {e.scope} · {e.verifiedAt.slice(0, 10)}
                    </p>
                  </div>
                ))}
              </section>
            )}
          </article>
        </>
      ) : (
        <p>
          Guarda un perfil para ver los datos que podrías compartir. <Link to="/perfil">Editar perfil</Link>
        </p>
      )}
    </ProfilePage>
  );
}
