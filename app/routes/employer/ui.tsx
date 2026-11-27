import type { ComponentProps, ReactNode } from "react";
import { isRouteErrorResponse, useLocation, useNavigation, useRouteError } from "react-router";
import { Badge, Button, ButtonLink, Notice } from "../../components/ui";
import { isAdminLocation, PageTrail, Workspace, type WorkspaceOrganization } from "../../components/editorial/navigation";
import "./style.css";

type Status = "pending" | "verified" | "suspended";
const labels: Record<Status, string> = { pending: "Pendiente de verificación", verified: "Verificada", suspended: "Suspendida" };

export function OrganizationBadge({ status }: { status: Status }) {
  return <Badge tone={status === "verified" ? "success" : "muted"}>{labels[status]}</Badge>;
}

export function EmployerSection({ title, children, intro, actions, organization, detail, parent, standalone }: {
  title: string;
  children: ReactNode;
  intro?: string;
  actions?: ReactNode;
  organization?: WorkspaceOrganization;
  detail?: string;
  parent?: { to: string; label: string };
  standalone?: boolean;
}) {
  const { pathname } = useLocation();
  const area = isAdminLocation(pathname) ? "admin" : pathname.startsWith("/perfil") ? "account" : "company";
  const content = (
    <section className="talento-ui employer shell">
      <title>{`${detail ?? title} | ElFrontend Talento`}</title>
      {detail && parent
        ? <PageTrail title={detail} parent={parent} />
        : <PageTrail title={title} detail={detail} />}
      <header className="editorial-heading employer-title">
        <div><h1>{detail ?? title}</h1>{intro && <p>{intro}</p>}</div>
        {actions}
      </header>
      {children}
    </section>
  );
  return standalone ? content : <Workspace area={area} organization={organization}>{content}</Workspace>;
}

export function EmployerErrorPage() {
  const error = useRouteError();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const message = isRouteErrorResponse(error) && typeof error.data?.message === "string"
    ? error.data.message
    : "Vuelve a intentarlo en unos minutos.";
  return (
    <EmployerSection standalone title={status === 404 ? "No encontramos este recurso" : status === 403 ? "Acceso restringido" : "No pudimos cargar esta página"}>
      <Notice tone="error">{message}</Notice>
      <p><ButtonLink to="/cuenta">Volver a mi cuenta</ButtonLink></p>
    </EmployerSection>
  );
}

export { ButtonLink as ActionLink, FormSelect, useEnhancedControls } from "../../components/ui";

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
