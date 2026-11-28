import { Button, ButtonLink } from "../../components/ui";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cvState } from "../../../workers/modules/profiles/cv";
import { readOwnProfile, type ProfileDraft } from "../../../workers/modules/profiles/profiles";
import { readPrivacy } from "../../../workers/modules/profiles/privacy";
import { profileStorageScope } from "../../../workers/modules/profiles/routes";
import { profileContext, privateHeaders } from "./shared.server";
import type { Route } from "./+types/edit";
import { CvEditor } from "./cv-editor";
import { EditorFields, toEditor, toPayload, type EditorState } from "./editor-fields";
import { ProfilePage } from "./layout";
export async function loader(args: Route.LoaderArgs) {
  const { env, actor } = await profileContext(args);
  const [profile, state, scope, privacy] = await Promise.all([
    readOwnProfile(env, actor.userId),
    cvState(env, actor.userId),
    profileStorageScope(actor.userId),
    readPrivacy(env, actor.userId),
  ]);
  return { profile, ...state, scope, removing: !!privacy.removal };
}
export function headers() {
  return privateHeaders;
}
function canCompare(draft: EditorState, profileId: string | null) {
  return draft.expectedProfileId === profileId || (draft.expectedProfileId === null && draft.revision === 0);
}
export default function Edit({ loaderData }: Route.ComponentProps) {
  const { scope, removing } = loaderData;
  const key = "elf:profile:draft:" + scope;
  const [draft, setDraft] = useState(() => toEditor(loaderData.profile));
  const [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [stale, setStale] = useState(false),
    [conflict, setConflict] = useState<ProfileDraft | null>(null);
  const [message, setMessage] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    setDraft(toEditor(loaderData.profile));
    setStale(false);
    setConflict(null);
    setError("");
    setMessage("");
    try {
      if (removing) sessionStorage.removeItem(key);
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const local = JSON.parse(raw) as EditorState;
        if (!canCompare(local, loaderData.profile?.id ?? null)) {
          sessionStorage.removeItem(key);
        } else if (
          Number.isSafeInteger(local.revision) &&
          Array.isArray(local.projects) &&
          Array.isArray(local.languages) &&
          Array.isArray(local.links) &&
          Array.isArray(local.modalities) &&
          typeof local.skills === "string"
        ) {
          setDraft({ ...toEditor(loaderData.profile), ...local });
          setMessage("Recuperamos el borrador de esta pestaña.");
          if (loaderData.profile && local.revision !== loaderData.profile.revision)
            setConflict(loaderData.profile);
        }
      }
    } catch {}
    setReady(true);
  }, [key, removing, loaderData.profile]);
  function change(p: EditorState) {
    setDraft(p);
    setMessage("");
    try {
      sessionStorage.setItem(key, JSON.stringify(p));
    } catch {
      setError("El navegador no pudo conservar una copia en esta pestaña.");
    }
  }
  async function save(candidate = draft) {
    if (busy || stale) return;
    if (candidate !== draft) change(candidate);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/me/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Profile-Account": scope },
        body: JSON.stringify(toPayload(candidate)),
      });
      if (response.status === 409) {
        const latest = await fetch("/api/me/profile", { headers: { "X-Profile-Account": scope } });
        if (latest.ok) {
          const { profile } = await latest.json<{ profile: ProfileDraft | null }>();
          if (!profile || !canCompare(candidate, profile.id)) {
            setStale(true);
            setConflict(null);
            setError("Este borrador pertenece a un perfil anterior. Vuelve a abrir el perfil actual.");
            return;
          }
          setConflict(profile);
        }
        setError("Otra sesión cambió el perfil. Tu borrador sigue disponible.");
        return;
      }
      if (!response.ok) {
        const result = await response.json<{ error: { message: string } }>();
        setError(result.error?.message ?? "Revisa el formulario.");
        return;
      }
      const result = await response.json<{ profile: ProfileDraft }>();
      setDraft(toEditor(result.profile));
      setConflict(null);
      try {
        sessionStorage.removeItem(key);
      } catch {}
      setMessage("Perfil guardado.");
    } catch {
      setError("No pudimos confirmar el guardado. Tu borrador sigue disponible para reintentar.");
    } finally {
      setBusy(false);
    }
  }
  const editorDisabled = !ready || busy || stale;
  return (
    <ProfilePage title="Mi perfil profesional" intro="Actualiza tu experiencia y elige qué compartes."
      actions={draft.expectedProfileId && !removing ? <div className="profile-actions">
        <ButtonLink to="/perfil/vista-previa">Vista previa</ButtonLink>
        <ButtonLink to="/perfil/portafolio" variant="primary">Gestionar portafolio</ButtonLink>
      </div> : undefined}>
      {removing ? (
        <p>
          Tu solicitud de eliminación está en curso. <Link to="/perfil/privacidad">Ver solicitud</Link>
        </p>
      ) : (
        <>
          <form
            className="profile-editor"
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              if (!conflict) void save();
            }}
          >
            <fieldset disabled={editorDisabled} style={{ border: 0, margin: 0, padding: 0 }}>
              <EditorFields p={draft} change={change} disabled={editorDisabled} />
              {conflict && (
                <section className="profile-card" aria-label="Comparar revisiones">
                  <h2>Revisar el conflicto</h2>
                  <p>Compara tu borrador con la revisión {conflict.revision} guardada.</p>
                  <details>
                    <summary>Ver diferencias</summary>
                    <dl>
                      {Object.entries(toEditor(conflict))
                        .filter(
                          ([k, v]) =>
                            k !== "revision" &&
                            k !== "expectedProfileId" &&
                            JSON.stringify(v) !== JSON.stringify(draft[k as keyof EditorState]),
                        )
                        .map(([k, v]) => (
                          <div key={k}>
                            <dt>{comparisonLabels[k] ?? k}</dt>
                            <dd>Guardado · {formatValue(v)}</dd>
                            <dd>Tu borrador · {formatValue(draft[k as keyof EditorState])}</dd>
                          </div>
                        ))}
                    </dl>
                  </details>
                  <div className="profile-actions">
                    <Button
                      type="button"
                      onClick={() =>
                        save({ ...draft, revision: conflict.revision, expectedProfileId: conflict.id })
                      }
                    >
                      Guardar mi borrador sobre esta revisión
                    </Button>
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => {
                        setDraft(toEditor(conflict));
                        setConflict(null);
                        setError("");
                        setMessage("Recuperaste la versión guardada.");
                        try {
                          sessionStorage.removeItem(key);
                        } catch {}
                      }}
                    >
                      Usar la versión guardada
                    </Button>
                  </div>
                </section>
              )}
              {!conflict && (
                <Button disabled={busy} type="submit">
                  {busy ? "Guardando…" : "Guardar perfil"}
                </Button>
              )}
            </fieldset>
          </form>
          {error && (
            <p role="alert">
              {error} {stale && <a href="/perfil">Abrir perfil actual</a>}
            </p>
          )}
          {message && <p role="status">{message}</p>}

          <CvEditor
            key={scope + (draft.expectedProfileId ?? "")}
            scope={scope}
            initial={loaderData.cv}
            version={loaderData.cvVersion}
            profileId={stale ? null : draft.expectedProfileId}
          />
        </>
      )}
    </ProfilePage>
  );
}
const comparisonLabels: Record<string, string> = {
  displayName: "Nombre",
  primaryRole: "Rol",
  skills: "Habilidades",
  level: "Nivel",
  experience: "Experiencia",
  salaryExpectation: "Salario",
  relocation: "Reubicación",
  languages: "Idiomas",
  availableFrom: "Disponibilidad",
  timeZone: "Zona horaria",
  modalities: "Modalidades",
  links: "Enlaces",
  projects: "Proyectos",
  shareLinks: "Compartir enlaces",
  shareProjects: "Compartir proyectos",
  visibility: "Visibilidad",
  contactAllowed: "Permiso de contacto",
};
function formatValue(value: unknown): string {
  if (value === null || value === "") return "Sin indicar";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (Array.isArray(value)) return value.map(formatValue).join(" · ") || "Ninguno";
  if (typeof value === "object")
    return Object.entries(value as object)
      .filter(([k]) => k !== "id")
      .map(([, v]) => formatValue(v))
      .join(" / ");
  return String(value);
}
