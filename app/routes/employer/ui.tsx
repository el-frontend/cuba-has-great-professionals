import { useState, useSyncExternalStore } from "react";
import type { ComponentProps, ReactNode } from "react";
import { isRouteErrorResponse, Link, NavLink, useNavigation, useRouteError } from "react-router";
import { Badge, Button, Notice, SelectField } from "../../components/ui";
import "../../components/ui/theme.css";
import "./style.css";

type Status = "pending" | "verified" | "suspended";
const labels: Record<Status, string> = { pending: "Pendiente de verificación", verified: "Verificada", suspended: "Suspendida" };

export function OrganizationBadge({ status }: { status: Status }) {
  return <Badge tone={status === "verified" ? "success" : "muted"}>{labels[status]}</Badge>;
}

export function EmployerSection({ title, children, intro, header }: {
  title: string;
  children: ReactNode;
  intro?: string;
  header?: ReactNode;
}) {
  return (
    <section className="talento-ui employer shell">
      <title>{`${title} | ElFrontend Talento`}</title>
      {header}
      <header className="employer-title">
        <h1>{title}</h1>
        {intro && <p>{intro}</p>}
      </header>
      {children}
    </section>
  );
}

export function EmployerNav({ orgId, name }: { orgId: string; name: string }) {
  const base = `/organizaciones/${orgId}`;
  return (
    <nav className="employer-nav" aria-label={`Área de ${name}`}>
      <NavLink to="/organizaciones" end>Mis organizaciones</NavLink>
      <NavLink to={base} end>{name}</NavLink>
      <NavLink to={`${base}/talento`}>Portafolios</NavLink>
      <NavLink to={`${base}/vacantes`}>Vacantes</NavLink>
      <NavLink to={`${base}/contactos`}>Conversaciones</NavLink>
      <NavLink to={`${base}/evaluaciones`}>Evaluaciones</NavLink>
    </nav>
  );
}

export function EmployerErrorPage() {
  const error = useRouteError();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const message = isRouteErrorResponse(error) && typeof error.data?.message === "string"
    ? error.data.message
    : "Vuelve a intentarlo en unos minutos.";
  return (
    <EmployerSection title={status === 404 ? "No encontramos este recurso" : status === 403 ? "Acceso restringido" : "No pudimos cargar esta página"}>
      <Notice tone="error">{message}</Notice>
      <p><ActionLink to="/cuenta">Volver a mi cuenta</ActionLink></p>
    </EmployerSection>
  );
}

export function ActionLink({ variant = "secondary", ...props }: ComponentProps<typeof Link> & {
  variant?: "primary" | "secondary" | "quiet";
}) {
  return <Link {...props} className={`te-button ${props.className ?? ""}`} data-variant={variant} />;
}

const subscribe = () => () => {};
const client = () => true;
const server = () => false;
export function useEnhancedControls() {
  return useSyncExternalStore(subscribe, client, server);
}

export function FormSelect({ initialValue, ...props }: Omit<ComponentProps<typeof SelectField>, "value" | "onChange"> & {
  initialValue: string;
  name: string;
}) {
  const [value, setValue] = useState(initialValue);
  const enhanced = useEnhancedControls();
  if (enhanced) return <SelectField {...props} value={value} onChange={(selected) => setValue(selected ?? "")} />;

  return (
    <label className="te-field employer-native">
      <span>{props.label}</span>
      <select name={props.name} defaultValue={value} disabled={props.disabled} required={props.required} className="te-control te-select">
        {props.options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
      </select>
    </label>
  );
}

export function SubmitButton({ children, ...props }: ComponentProps<typeof Button>) {
  const navigation = useNavigation();
  return <Button {...props} type="submit" disabled={props.disabled || navigation.state === "submitting"}>{children}</Button>;
}

export const levelOptions = [
  { value: "", label: "Todos" }, { value: "junior", label: "Junior" }, { value: "mid", label: "Intermedio" },
  { value: "senior", label: "Senior" }, { value: "lead", label: "Líder" },
];
export const modalityOptions = [
  { value: "", label: "Cualquiera" }, { value: "remote_cuba", label: "Remoto desde Cuba" },
  { value: "visa_sponsorship", label: "Patrocinio de visa" },
];
export const languageOptions = [
  { value: "", label: "Todos" }, { value: "es", label: "Español" },
  { value: "en", label: "Inglés" }, { value: "fr", label: "Francés" },
  { value: "pt", label: "Portugués" },
];
