import { useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { Badge, Button, EmptyState, FilterChip, Icon, Notice, SearchField, SelectField, Sheet, TextAreaField } from "../../app/components/ui";
import { ProfileCard } from "../../app/components/portafolios/profile-card";
import "../../app/components/ui/theme.css";
import "../../app/components/portafolios/gallery.css";
import "./portafolios-preview.css";

type Profile = {
  id: string;
  name: string;
  initials: string;
  role: string;
  city: string;
  level: string;
  english: string;
  mode: string;
  available: boolean;
  canContact: boolean;
  tags: string[];
  project: string;
  category: string;
  work: string;
  details: string;
};

const profiles: readonly Profile[] = [
  {
    id: "aula", name: "Ana Cabrera", initials: "AC", role: "Frontend Developer", city: "La Habana",
    level: "Senior", english: "B2", mode: "Remoto", available: true, canContact: true,
    tags: ["React", "TypeScript", "Accesibilidad"], project: "Aula Abierta", category: "Educación",
    work: "Construyó el catálogo de cursos y diseñó su navegación por teclado.",
    details: "Implementó filtros de cursos y documentación para que el equipo pudiera reutilizar los patrones de accesibilidad en otras pantallas.",
  },
  {
    id: "faro", name: "Mateo Peña", initials: "MP", role: "Full-stack Developer", city: "Santa Clara",
    level: "Senior", english: "C1", mode: "Remoto", available: false, canContact: true,
    tags: ["Node.js", "PostgreSQL", "TypeScript"], project: "Faro Retail", category: "Comercio",
    work: "Construyó el panel de inventario y los avisos de reposición.",
    details: "Diseñó el historial de movimientos y un resumen por sucursal para ayudar a los equipos a priorizar la reposición.",
  },
  {
    id: "mapa", name: "Lucía Acosta", initials: "LA", role: "Product Designer", city: "Santiago de Cuba",
    level: "Semi senior", english: "", mode: "Reubicación", available: true, canContact: false,
    tags: ["Figma", "UX Research", "Design Systems"], project: "Mapa Vivo", category: "Movilidad",
    work: "Diseñó el mapa de rutas accesibles y probó el flujo de reporte en móvil.",
    details: "Prototipó los detalles de cada ruta y simplificó el formulario para reportar barreras de accesibilidad desde la calle.",
  },
];

const suggestions = [
  "React", "TypeScript", "Accesibilidad", "Frontend Developer", "Full-stack Developer", "Node.js",
  "PostgreSQL", "Figma", "UX Research", "Design Systems", "Product Designer",
];

type Filters = { search: string; level: string; english: string; mode: string; availability: string };
type FilterKey = Exclude<keyof Filters, "search">;
const initialFilters: Filters = { search: "", level: "", english: "", mode: "", availability: "" };
const filterFields = [
  { key: "level", label: "Nivel", options: [{ value: "", label: "Todos" }, { value: "Senior", label: "Senior" }, { value: "Semi senior", label: "Semi senior" }] },
  { key: "english", label: "Inglés", options: [{ value: "", label: "Todos" }, { value: "B2", label: "B2 · Intermedio alto" }, { value: "C1", label: "C1 · Avanzado" }] },
  { key: "mode", label: "Modalidad", options: [{ value: "", label: "Cualquiera" }, { value: "Remoto", label: "Remoto desde Cuba" }, { value: "Reubicación", label: "Reubicación" }] },
  { key: "availability", label: "Disponibilidad", options: [{ value: "", label: "Cualquiera" }, { value: "available", label: "Disponible ahora" }, { value: "soon", label: "Más adelante" }] },
] satisfies { key: FilterKey; label: string; options: { value: string; label: string }[] }[];
const sortOptions = [{ value: "featured", label: "Destacados" }, { value: "name", label: "Nombre (A–Z)" }];
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");

function ProjectCover({ profile }: { profile: Profile }) {
  return (
    <div className="project-cover" data-project={profile.id} aria-hidden="true">
      <span className="cover-category">{profile.category}</span>
      <div className="art-window">
        <div className="art-bar"><i /><i /><i /><span>{profile.project}</span></div>
        {profile.id === "aula" && (
          <div className="art-lesson">
            <div className="art-lesson-hero"><b>Aprende a tu ritmo.</b><span>Explora los cursos</span><i /></div>
            <div className="art-lessons"><i /><i /><i /></div>
          </div>
        )}
        {profile.id === "faro" && (
          <div className="art-retail">
            <div className="art-sidebar"><i /><i /><i /><i /></div>
            <div className="art-chart"><b>Inventario</b><span>Productos por sucursal</span><div><i /><i /><i /><i /><i /><i /><i /></div></div>
          </div>
        )}
        {profile.id === "mapa" && (
          <div className="art-map">
            <div className="art-map-label"><b>Rutas accesibles</b><span>Centro histórico</span></div>
            <i className="art-route" /><i className="art-start" /><i className="art-destination" />
          </div>
        )}
      </div>
    </div>
  );
}

function ProfileSheet({ profile, onClose, returnFocus, mobile }: {
  profile: Profile;
  onClose: () => void;
  returnFocus: React.RefObject<HTMLElement | null>;
  mobile: boolean;
}) {
  const [step, setStep] = useState<"profile" | "contact" | "sent">("profile");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const contactField = useRef<HTMLTextAreaElement>(null);
  const contactButton = useRef<HTMLButtonElement>(null);
  const successHeading = useRef<HTMLHeadingElement>(null);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (message.trim().length < 20) {
      setError("Escribe al menos 20 caracteres e incluye información sobre el puesto.");
      contactField.current?.focus();
      return;
    }
    setStep("sent");
    requestAnimationFrame(() => successHeading.current?.focus());
  }

  return (
    <Sheet title={profile.name} description={`${profile.role} · ${profile.city}, Cuba`} open
      onOpenChange={(open) => { if (!open) onClose(); }} returnFocus={returnFocus} compact={mobile}>
      {step === "profile" && (
        <div className="profile-details">
          <div className="te-tag-row">
            <Badge tone={profile.available ? "success" : "muted"}>
              {profile.available && <Icon name="check" />}
              {profile.available ? "Disponible ahora" : "Disponible más adelante"}
            </Badge>
            <Badge>{profile.level}</Badge>
            <Badge>{profile.english ? `Inglés ${profile.english}` : "Inglés sin indicar"}</Badge>
          </div>
          <ProjectCover profile={profile} />
          <section>
            <h3>{profile.project}</h3>
            <p>{profile.work} {profile.details}</p>
            <div className="te-tag-row">{profile.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>
          </section>
          <section className="contact-details">
            <h3>Contacto directo</h3>
            {profile.canContact ? (
              <>
                <p>Escríbele sobre tu vacante y cómo puede responderte.</p>
                <Button ref={contactButton} onClick={() => {
                  setStep("contact");
                  requestAnimationFrame(() => contactField.current?.focus());
                }}>Contactar</Button>
              </>
            ) : <Notice>El contacto está pausado por la profesional.</Notice>}
          </section>
        </div>
      )}
      {step === "contact" && (
        <form className="contact-form" onSubmit={send}>
          <Button variant="quiet" onClick={() => {
            setStep("profile");
            requestAnimationFrame(() => contactButton.current?.focus());
          }}>Volver al perfil</Button>
          <h3>Escribe sobre tu vacante</h3>
          <TextAreaField ref={contactField} label="Mensaje" value={message} error={error}
            description="Incluye el puesto, la modalidad y una forma de responderte."
            placeholder="Hola, tenemos una vacante frontend para…"
            onChange={(event) => {
              setMessage(event.target.value);
              if (error && event.target.value.trim().length >= 20) setError("");
            }} />
          <Button type="submit">Simular contacto <Icon name="arrow" /></Button>
        </form>
      )}
      {step === "sent" && (
        <div className="contact-form">
          <h3 ref={successHeading} tabIndex={-1}>Simulación completada</h3>
          <Notice tone="success">Puedes volver a la búsqueda o revisar el perfil otra vez.</Notice>
          <Button onClick={onClose}>Volver a la búsqueda</Button>
        </div>
      )}
    </Sheet>
  );
}

function Catalog({ onOpen }: { onOpen: (event: MouseEvent<HTMLButtonElement>) => void }) {
  const [level, setLevel] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>("C1");
  const [required, setRequired] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState("");
  const levels = [...filterFields[0].options.slice(1), { value: "mid", label: "Junior (sin perfiles)", disabled: true }];

  return (
    <main className="catalog">
      <header className="catalog-lead">
        <h1>Componentes de Portafolios</h1>
        <p>Prueba los estados y abre un perfil con los mismos componentes que usa la búsqueda.</p>
      </header>
      <section className="example-card">
        <h2>Selectores y búsqueda</h2>
        <div className="examples-grid">
          <SelectField label="Nivel" value={level} onChange={setLevel} options={levels} description="Abre el menú y recorre las opciones con las flechas." />
          <SelectField label="Inglés" value={language} onChange={setLanguage} options={filterFields[1].options} description="Selección inicial de ejemplo." />
          <SelectField label="Modalidad" value="Remoto" onChange={() => {}} options={filterFields[2].options} disabled description="Campo deshabilitado." />
          <SelectField label="Disponibilidad" value={required} onChange={setRequired} options={filterFields[3].options.slice(1)}
            required error={required === null ? "Selecciona la disponibilidad." : undefined} />
          <SearchField label="Puesto o tecnología" suggestions={suggestions} value={query} onChange={setQuery}
            placeholder="React, Figma, Node.js…" description="Escribe para filtrar sugerencias o usa texto libre." />
          <TextAreaField label="Mensaje de ejemplo" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Hola, tenemos una vacante…" />
        </div>
      </section>
      <section className="example-card">
        <h2>Acciones y estados</h2>
        <div className="example-blocks">
          <div className="te-tag-row">
            <Button onClick={onOpen}>Abrir ficha <Icon name="arrow" /></Button>
            <Button variant="secondary" aria-pressed={saved} onClick={() => setSaved(!saved)}>
              <Icon name={saved ? "check" : "bookmark"} />{saved ? "Guardado" : "Guardar"}
            </Button>
            <Button disabled>Contactar</Button>
          </div>
          <div className="te-tag-row"><Badge>React</Badge><Badge tone="success">Disponible ahora</Badge><Badge tone="muted">Disponible más adelante</Badge></div>
          <Notice tone="success">La búsqueda se actualizó.</Notice>
          <Notice tone="error">No se pudo guardar el perfil. Inténtalo de nuevo.</Notice>
          <EmptyState title="Sin resultados" description="Prueba con un puesto distinto o quita un filtro." />
        </div>
      </section>
    </main>
  );
}

function Preview() {
  const [tab, setTab] = useState<"search" | "catalog">("search");
  const [mobile, setMobile] = useState(false);
  const [draft, setDraft] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState("featured");
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [savedOnly, setSavedOnly] = useState(false);
  const [activeProfile, setActiveProfile] = useState<Profile | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const appliedFields = filterFields.flatMap(({ key, label, options }) => {
    if (!filters[key]) return [];
    const value = options.find((option) => option.value === filters[key])?.label;
    return [{ key, label: `${label} · ${value}` }];
  });

  const query = normalize(filters.search);
  const visible = profiles.filter((profile) =>
    (!savedOnly || saved.has(profile.id)) &&
    (!query || normalize([profile.name, profile.role, profile.project, ...profile.tags].join(" ")).includes(query)) &&
    (!filters.level || filters.level === profile.level) &&
    (!filters.english || filters.english === profile.english) &&
    (!filters.mode || filters.mode === profile.mode) &&
    (!filters.availability || profile.available === (filters.availability === "available"))
  );
  if (sort === "name") visible.sort((first, second) => first.name.localeCompare(second.name, "es"));

  function resetFilters() {
    setFilters(initialFilters);
    setDraft(initialFilters);
  }

  function removeFilter(key: keyof Filters) {
    setFilters((previous) => ({ ...previous, [key]: "" }));
    setDraft((previous) => ({ ...previous, [key]: "" }));
  }

  function openProfile(profile: Profile, event: MouseEvent<HTMLButtonElement>) {
    returnFocus.current = event.currentTarget;
    setActiveProfile(profile);
  }

  function toggleSaved(id: string) {
    setSaved((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="talento-ui">
      <header className="preview-tools">
        <span className="preview-label">Prototipo · Datos de ejemplo</span>
        <nav aria-label="Vistas del prototipo" className="preview-switch">
          <Button variant="quiet" aria-pressed={tab === "search"} onClick={() => setTab("search")}>Portafolios</Button>
          <Button variant="quiet" aria-pressed={tab === "catalog"} onClick={() => setTab("catalog")}>Componentes</Button>
        </nav>
        <div className="preview-switch preview-device" role="group" aria-label="Ancho de vista">
          <Button variant="quiet" aria-pressed={!mobile} aria-label="Vista de escritorio" onClick={() => setMobile(false)}><Icon name="desktop" /></Button>
          <Button variant="quiet" aria-pressed={mobile} aria-label="Vista móvil" onClick={() => setMobile(true)}><Icon name="mobile" /></Button>
        </div>
      </header>
      <div className="preview-frame" data-mobile={mobile}>
        {tab === "catalog" ? <Catalog onOpen={(event) => openProfile(profiles[0], event)} /> : (
          <>
            <header className="site-header">
              <span className="site-brand"><span className="brand-mark" aria-hidden="true">E</span> ElFrontend <small>Talento</small></span>
              <Button variant="secondary" aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}>
                <Icon name="bookmark" /> Guardados{saved.size > 0 ? ` (${saved.size})` : ""}
              </Button>
            </header>
            <main>
              <section className="portfolio-hero">
                <div className="hero-copy">
                  <h1>Conoce su trabajo.</h1>
                  <p>Explora proyectos de profesionales en Cuba y contacta directamente a quienes encajen con tu equipo.</p>
                </div>
                <form className="filter-panel" aria-label="Filtros de profesionales" onSubmit={(event) => {
                  event.preventDefault();
                  setDraft({ ...draft, search: draft.search.trim() });
                  setFilters({ ...draft, search: draft.search.trim() });
                }}>
                  <div className="filter-grid">
                    <div className="filter-search">
                      <SearchField label="Puesto o tecnología" suggestions={suggestions} value={draft.search}
                        onChange={(search) => setDraft({ ...draft, search })} placeholder="React, diseño…"
                      />
                    </div>
                    {filterFields.map(({ key, label, options }) => (
                      <SelectField key={key} label={label} options={options} value={draft[key]}
                        onChange={(value) => setDraft({ ...draft, [key]: value ?? "" })} />
                    ))}
                  </div>
                  <div className="filter-actions">
                    <Button variant="quiet" onClick={resetFilters}>Limpiar filtros</Button>
                    <Button type="submit"><Icon name="search" /> Buscar perfiles</Button>
                  </div>
                </form>
              </section>
              <section className="gallery" aria-labelledby="results-title">
                <div className="results-header">
                  <div>
                    <h2 id="results-title">{savedOnly ? "Perfiles guardados" : "Explora los portafolios"}</h2>
                    <p role="status">{visible.length} {visible.length === 1 ? "perfil" : "perfiles"}</p>
                  </div>
                  <SelectField label="Ordenar por" options={sortOptions} value={sort} onChange={(value) => setSort(value ?? "featured")} />
                </div>
                {(filters.search || appliedFields.length > 0) && (
                  <div className="te-tag-row applied-filters" role="group" aria-label="Filtros aplicados">
                    {filters.search && <FilterChip label={filters.search} onRemove={() => removeFilter("search")} />}
                    {appliedFields.map(({ key, label }) => (
                      <FilterChip key={key} label={label} onRemove={() => removeFilter(key)} />
                    ))}
                  </div>
                )}
                {visible.length > 0 ? (
                  <div className="gallery-grid">
                    {visible.map((profile) => (
                      <ProfileCard key={profile.id} name={profile.name} initials={profile.initials} role={profile.role}
                        location={profile.city} project={profile.project} contribution={profile.work} skills={profile.tags}
                        cover={<ProjectCover profile={profile} />} saved={saved.has(profile.id)}
                        onSave={() => toggleSaved(profile.id)} onOpen={(event) => openProfile(profile, event)} />
                    ))}
                  </div>
                ) : (
                  <EmptyState title={savedOnly && saved.size === 0 ? "Todavía no has guardado perfiles" : "Sin resultados"}
                    description={savedOnly && saved.size === 0 ? "Usa el marcador de una tarjeta para encontrar el perfil aquí." : "Prueba con otro puesto o quita filtros."}
                    action={savedOnly && saved.size === 0
                      ? <Button variant="secondary" onClick={() => setSavedOnly(false)}>Explorar portafolios</Button>
                      : <Button variant="secondary" onClick={resetFilters}>Limpiar filtros</Button>}
                  />
                )}
              </section>
            </main>
          </>
        )}
      </div>
      {activeProfile && <ProfileSheet key={activeProfile.id} profile={activeProfile} onClose={() => setActiveProfile(null)}
        returnFocus={returnFocus} mobile={mobile} />}
    </div>
  );
}

const root = document.getElementById("preview");
if (root) createRoot(root).render(<Preview />);
