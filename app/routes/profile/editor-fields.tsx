import type { ProfileDraft, ProfileFields } from "../../../workers/modules/profiles/model";
import { Button, Card, SelectField } from "../../components/ui";

export const modalities = {
  remote_cuba: "Trabajo remoto desde Cuba",
  visa_sponsorship: "Patrocinio de visa",
};
export const links = { linkedin: "LinkedIn", github: "GitHub", x: "X", website: "Sitio personal" };
export const levels = { junior: "Junior", mid: "Intermedio", senior: "Senior", lead: "Lead" };
const empty: ProfileFields = {
  displayName: "",
  primaryRole: "",
  skills: [],
  level: null,
  experience: "",
  salaryExpectation: "",
  relocation: false,
  languages: [],
  availableFrom: null,
  timeZone: null,
  modalities: [],
  links: [],
  projects: [],
  shareLinks: false,
  shareProjects: false,
  publishPublic: false,
  visibility: "private",
  contactAllowed: false,
};
const list = (value: string) =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
export function toEditor(profile: ProfileDraft | null) {
  const { id, revision, publishPublic: _legacy, ...p } = profile ?? { ...empty, id: null, revision: 0 };
  return {
    ...p,
    revision,
    expectedProfileId: id,
    skills: p.skills.join(", "),
    projects: p.projects.map((pr) => ({ ...pr, technologies: pr.technologies.join(", ") })),
  };
}
export type EditorState = ReturnType<typeof toEditor>;
export function toPayload(draft: EditorState) {
  // Local drafts from before the moderation change can contain this legacy preference.
  const { publishPublic: _legacy, ...p } = draft as EditorState & { publishPublic?: boolean };
  return {
    ...p,
    skills: list(p.skills),
    projects: p.projects.map((pr) => ({ ...pr, technologies: list(pr.technologies) })),
    links: p.links.filter((l) => l.url.trim()),
  };
}
export function EditorFields({ p, change }: { p: EditorState; change: (p: EditorState) => void }) {
  function update<K extends keyof EditorState>(k: K, v: EditorState[K]) {
    change({ ...p, [k]: v });
  }
  function label(
    name: string,
    key: "displayName" | "primaryRole" | "skills" | "salaryExpectation",
    max: number,
  ) {
    return (
      <label>
        {name}
        <input maxLength={max} value={p[key]} onChange={(e) => update(key, e.target.value)} />
      </label>
    );
  }
  function editProject(
    id: string,
    key: "name" | "url" | "contribution" | "technologies" | "outcome",
    value: string,
  ) {
    update(
      "projects",
      p.projects.map((row) => (row.id === id ? { ...row, [key]: value } : row)),
    );
  }
  return (
    <>
      <fieldset>
        <legend>Perfil profesional</legend>
        <p>Para aparecer en búsquedas, completa tu nombre, rol y al menos una habilidad.</p>
        <div className="grid">
          {label("Nombre profesional", "displayName", 120)}
          {label("Rol principal", "primaryRole", 120)}
        </div>
        {label("Habilidades (separadas por comas)", "skills", 4800)}
        <SelectField label="Nivel" value={p.level ?? ""}
          onChange={(level) => update("level", (level || null) as EditorState["level"])}
          options={[{ value: "", label: "Sin indicar" }, ...Object.entries(levels).map(([value, label]) => ({ value, label }))]} />
        <label>
          Experiencia
          <textarea
            maxLength={3000}
            value={p.experience}
            onChange={(e) => update("experience", e.target.value)}
          />
        </label>
      </fieldset>
      <fieldset>
        <legend>Idiomas</legend>
        {p.languages.map((lang, i) => (
          <div key={i} className="profile-card">
            <div className="grid">
              <label>
                Idioma {i + 1} (código)
                <input
                  value={lang.code}
                  placeholder="es"
                  maxLength={35}
                  onChange={(e) =>
                    update(
                      "languages",
                      p.languages.map((v, n) => (n === i ? { ...v, code: e.target.value } : v)),
                    )
                  }
                />
              </label>
              <label>
                Dominio del idioma {i + 1}
                <input
                  placeholder="C1"
                  maxLength={32}
                  value={lang.level}
                  onChange={(e) =>
                    update(
                      "languages",
                      p.languages.map((v, n) => (n === i ? { ...v, level: e.target.value } : v)),
                    )
                  }
                />
              </label>
            </div>
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                update(
                  "languages",
                  p.languages.filter((_, n) => n !== i),
                )
              }
            >
              Quitar idioma {i + 1}
            </Button>
          </div>
        ))}
        {p.languages.length < 20 && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => update("languages", [...p.languages, { code: "", level: "" }])}
          >
            Añadir idioma
          </Button>
        )}
      </fieldset>
      <fieldset>
        <legend>Disponibilidad y preferencias</legend>
        <div className="grid">
          <label>
            Disponible desde
            <input
              type="date"
              value={p.availableFrom ?? ""}
              onChange={(e) => update("availableFrom", e.target.value || null)}
            />
          </label>
          <label>
            Zona horaria
            <input
              placeholder="America/Havana"
              maxLength={80}
              value={p.timeZone ?? ""}
              onChange={(e) => update("timeZone", e.target.value || null)}
            />
          </label>
        </div>
        {label("Expectativas salariales (opcional)", "salaryExpectation", 160)}
        {(Object.keys(modalities) as (keyof typeof modalities)[]).map((kind) => (
          <label className="check" key={kind}>
            <input
              type="checkbox"
              checked={p.modalities.includes(kind)}
              onChange={(e) =>
                update(
                  "modalities",
                  e.target.checked ? [...p.modalities, kind] : p.modalities.filter((v) => v !== kind),
                )
              }
            />
            {modalities[kind]}
          </label>
        ))}
        <label className="check">
          <input
            type="checkbox"
            checked={p.relocation}
            onChange={(e) => update("relocation", e.target.checked)}
          />
          Me interesa reubicarme
        </label>
      </fieldset>
      <fieldset>
        <legend>Enlaces profesionales</legend>
        <div className="grid">
          {(Object.keys(links) as (keyof typeof links)[]).map((kind) => (
            <label key={kind}>
              {links[kind]}
              <input
                type="url"
                placeholder="https://"
                value={p.links.find((l) => l.kind === kind)?.url ?? ""}
                onChange={(e) =>
                  update("links", [...p.links.filter((l) => l.kind !== kind), { kind, url: e.target.value }])
                }
              />
            </label>
          ))}
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={p.shareLinks}
            onChange={(e) => update("shareLinks", e.target.checked)}
          />
          Mostrar estos enlaces según la visibilidad elegida
        </label>
      </fieldset>
      <fieldset>
        <legend>Proyectos</legend>
        {p.projects.map((pr, i) => (
          <Card as="div" key={pr.id} className="profile-card">
            <h3>Proyecto {i + 1}</h3>
            <div className="grid">
              <label>
                Nombre del proyecto
                <input
                  maxLength={120}
                  value={pr.name}
                  onChange={(e) => editProject(pr.id, "name", e.target.value)}
                />
              </label>
              <label>
                URL del proyecto
                <input
                  type="url"
                  value={pr.url}
                  onChange={(e) => editProject(pr.id, "url", e.target.value)}
                />
              </label>
            </div>
            <label>
              Mi contribución
              <textarea
                maxLength={1200}
                value={pr.contribution}
                onChange={(e) => editProject(pr.id, "contribution", e.target.value)}
              />
            </label>
            <label>
              Tecnologías (separadas por comas)
              <input
                value={pr.technologies}
                onChange={(e) => editProject(pr.id, "technologies", e.target.value)}
              />
            </label>
            <label>
              Resultado
              <textarea
                maxLength={1200}
                value={pr.outcome}
                onChange={(e) => editProject(pr.id, "outcome", e.target.value)}
              />
            </label>
            <Button
              variant="secondary"
              onClick={() =>
                update(
                  "projects",
                  p.projects.filter((v) => v.id !== pr.id),
                )
              }
            >
              Quitar proyecto {i + 1}
            </Button>
          </Card>
        ))}
        {p.projects.length < 20 && (
          <Button
            variant="secondary"
            type="button"
            onClick={() =>
              update("projects", [
                ...p.projects,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  url: "",
                  contribution: "",
                  technologies: "",
                  outcome: "",
                },
              ])
            }
          >
            Añadir proyecto
          </Button>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={p.shareProjects}
            onChange={(e) => update("shareProjects", e.target.checked)}
          />
          Mostrar mis proyectos según la visibilidad elegida
        </label>
      </fieldset>
      <fieldset>
        <legend>Visibilidad y contacto</legend>
        <SelectField label="Visibilidad del perfil" value={p.visibility}
          onChange={(value) => {
            if (value === "private" || value === "visible" || value === "paused") {
              update("visibility", value);
            }
          }}
          options={[
            { value: "private", label: "Privado" },
            { value: "visible", label: "Visible para empresas verificadas" },
            { value: "paused", label: "En pausa" },
          ]} />
        <p>Revisa qué proyectos y enlaces quieres compartir antes de enviar tu portafolio público.</p>
        <label className="check">
          <input
            type="checkbox"
            checked={p.contactAllowed}
            onChange={(e) => update("contactAllowed", e.target.checked)}
          />
          Permitir que empresas verificadas me contacten cuando mi perfil sea visible
        </label>
      </fieldset>
    </>
  );
}
