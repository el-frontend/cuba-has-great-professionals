import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { Button, ButtonLink, Icon, useEnhancedControls } from "../ui";
import "./editorial.css";

const glyphPaths = {
  grid: "M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  brief: "M3 7h18v14H3zM8 7V4h8v3M3 13h18m-11 0v2h4v-2",
  chat: "M20 11a8 8 0 0 1-8 8H4l1.6-3A8 8 0 1 1 20 11ZM8 11h8",
  calendar: "M3 5h18v16H3zM16 3v4M8 3v4M3 11h18m-13 5h3",
  building: "M6 21V4h12v17M3 21h18M9 8h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1",
  file: "M14 2H6v20h12V8zm0 0v6h4M9 13h6m-6 4h6",
  shield: "M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9zm-3-10 2 2 4-4",
  menu: "M4 6h16M4 12h16M4 18h16",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0Zm-1 5 5 5",
  back: "M20 12H5m6 6-6-6 6-6",
};

export type GlyphName = keyof typeof glyphPaths;

export function Glyph({ name }: { name: GlyphName }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={glyphPaths[name]} />
  </svg>;
}

type Destination = { label: string; to: string };
type NavItem = Destination & { icon: GlyphName; end?: boolean };
export type WorkspaceOrganization = { id: string; name: string; status?: "pending" | "verified" | "suspended" };
type Area = "account" | "company" | "admin";

const home = { label: "Inicio", to: "/" };
const account = { label: "Mi cuenta", to: "/cuenta" };
const administration = { label: "Administración", to: "/admin" };
const directory = { label: "Directorio de empresas", to: "/empresas" };
const publicPortfolios = { label: "Portafolios", to: "/portafolios" };
const organizations = { label: "Mis organizaciones", to: "/organizaciones" };

export const adminItems: NavItem[] = [
  { to: "/admin/portafolios", label: "Portafolios", icon: "brief" },
  { to: "/admin/directorio", label: "Referencias", icon: "file" },
  { to: "/admin/perfiles", label: "Perfiles", icon: "user" },
  { to: "/admin/empresas", label: "Verificación de empresas", icon: "building" },
  { to: "/admin/contactos", label: "Reportes de contacto", icon: "chat" },
  { to: "/operaciones/evaluaciones", label: "Evaluaciones", icon: "calendar" },
];

const accountItems: NavItem[] = [
  { ...account, label: "Resumen", icon: "grid", end: true },
  { to: "/perfil", label: "Perfil profesional", icon: "user", end: true },
  { to: "/perfil/portafolio", label: "Mi portafolio", icon: "brief" },
  { to: "/perfil/contactos", label: "Conversaciones", icon: "chat" },
  { to: "/perfil/evaluaciones", label: "Mis evaluaciones", icon: "calendar" },
  { to: "/perfil/privacidad", label: "Privacidad", icon: "shield" },
  { ...organizations, icon: "building" },
];

function companyItems(organization?: WorkspaceOrganization): NavItem[] {
  const items: NavItem[] = [
    { ...account, label: "Resumen de cuenta", icon: "grid", end: true },
    { ...organizations, icon: "building", end: true },
  ];
  if (!organization) return items;
  const base = `/organizaciones/${encodeURIComponent(organization.id)}`;
  items.push({ label: organization.name, to: base, icon: "building", end: true });
  if (!organization.status || organization.status === "verified") items.push(
    { to: `${base}/talento`, label: "Portafolios", icon: "search" },
    { to: `${base}/vacantes`, label: "Vacantes", icon: "brief" },
  );
  if (organization.status !== "pending") items.push({ to: `${base}/contactos`, label: "Conversaciones", icon: "chat" });
  if (!organization.status || organization.status === "verified") items.push(
    { to: `${base}/evaluaciones`, label: "Evaluaciones", icon: "calendar" },
  );
  return items;
}

const WorkspaceContext = createContext<WorkspaceOrganization | undefined>(undefined);

export function Workspace({ area, organization, operator = false, children }: {
  area: Area;
  organization?: WorkspaceOrganization;
  operator?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const location = useLocation();
  const toggle = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const enhanced = useEnhancedControls();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const expanded = openedAt === location.key;
  const isAdmin = area === "admin";
  const label = isAdmin ? "Administración" : area === "company" ? "Área de empresa" : "Mi cuenta";
  const items: NavItem[] = isAdmin
    ? [{ ...administration, label: "Resumen", icon: "grid", end: true }, ...adminItems]
    : area === "company" ? companyItems(organization) : accountItems;

  useEffect(() => {
    if (openedAt && openedAt !== location.key) {
      setOpenedAt(null);
      content.current?.focus({ preventScroll: true });
    }
  }, [openedAt, location.key]);

  return <WorkspaceContext.Provider value={organization}>
    <div className="editorial-workspace" data-enhanced={enhanced}>
      <div className="editorial-mobile-nav">
        <span>{label}</span>
        <Button ref={toggle} type="button" variant="secondary" aria-expanded={expanded} aria-controls={id}
          onClick={() => setOpenedAt(expanded ? null : location.key)}>
          <Glyph name="menu" /> Menú
        </Button>
      </div>
      <aside className="editorial-rail" data-expanded={expanded} id={id}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            setOpenedAt(null);
            toggle.current?.focus();
          }
        }}>
        <div className="editorial-rail-inner">
          <div className="editorial-rail-title">{label}</div>
          <nav aria-label={`Secciones de ${label}`}>
            <ul>{items.map(({ to, label, icon, end }) => <li key={to}>
              <NavLink to={to} end={end} className={({ isActive }) =>
                isActive || to === "/perfil" && /\/perfil\/vista-previa\/?$/.test(location.pathname) ? "editorial-nav-active" : undefined}>
                <Glyph name={icon} /> <span>{label}</span>
              </NavLink>
            </li>)}</ul>
          </nav>
          <div className="editorial-rail-footer">
            {isAdmin && <Link to="/cuenta">Volver a Mi cuenta</Link>}
            {operator && !isAdmin && <Link to="/admin">Administración <Icon name="arrow" /></Link>}
            <Link to="/">Ir al sitio público <Icon name="arrow" /></Link>
          </div>
        </div>
      </aside>
      <div className="editorial-content" ref={content} tabIndex={-1}>{children}</div>
    </div>
  </WorkspaceContext.Provider>;
}

export function isAdminLocation(pathname: string) {
  return /^\/(?:admin(?:\/|$)|operaciones\/evaluaciones(?:\/|$))/.test(pathname);
}

function ancestors(pathname: string, organization?: WorkspaceOrganization): Destination[] {
  const [, area, group, section, detail] = pathname.split("/");
  if (isAdminLocation(pathname)) {
    if (area === "admin" && !group) return [account];
    const parent = adminItems.find(({ to }) => pathname.startsWith(to + "/"));
    return parent ? [administration, parent] : [administration];
  }
  if (area === "perfil") {
    if (group === "vista-previa") return [account, { label: "Perfil profesional", to: "/perfil" }];
    if (group === "contactos" && section) return [account, { label: "Conversaciones", to: "/perfil/contactos" }];
    return [account];
  }
  if (area === "organizaciones") {
    if (!group) return [account];
    if (!section) return [account, organizations];
    const org = { label: organization?.name ?? "Organización", to: `/organizaciones/${group}` };
    const parent = companyItems(organization).find(({ to }) => to === `${org.to}/${section}`);
    return detail && parent ? [account, organizations, org, parent] : [account, organizations, org];
  }
  if (area === "evaluaciones") return [home];
  if (area === "empresas") return group ? [home, directory] : [home];
  if (area === "aportar") return [home, directory];
  if (area === "portafolios") return group ? [home, publicPortfolios] : [home];
  if (area === "cuenta" && group) return [home, { label: "Iniciar sesión", to: "/cuenta" }];
  return [home];
}

export function PageTrail({ title, parent, detail, children, compact = false }: {
  title: string;
  parent?: Destination;
  detail?: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  const location = useLocation();
  const organization = useContext(WorkspaceContext);
  const path = location.pathname.replace(/\/$/, "") || "/";
  const trail = ancestors(path, organization);
  if (parent) {
    if (trail.at(-1)?.to === parent.to.split("?")[0]) trail.pop();
    trail.push(parent);
  }
  if (detail && trail.at(-1)?.label !== title) trail.push({ label: title, to: path });
  const back = trail.at(-1);
  return <div className="editorial-trail">
    <nav aria-label="Ruta de navegación">
      <ol>{trail.map(({ to, label }) => <li key={to}><Link to={to}>{label}</Link></li>)}
        <li>{compact ? <span aria-current="page">{detail ?? title}</span>
          : <Link to={location.pathname + location.search} aria-current="page">{detail ?? title}</Link>}</li>
      </ol>
    </nav>
    {back && !compact && <ButtonLink to={back.to} className="editorial-back"><Glyph name="back" /> Volver a {back.label}</ButtonLink>}
    {children}
  </div>;
}
