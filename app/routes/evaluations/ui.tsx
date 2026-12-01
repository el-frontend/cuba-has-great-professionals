import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { Form, useLocation } from "react-router";
import { isAdminLocation, PageTrail, Workspace, type WorkspaceOrganization } from "../../components/editorial/navigation";
import { Badge, Card, CardHeader, Icon, Notice } from "../../components/ui";
import { ActionLink, SubmitButton } from "../employer/ui";
import type { Billing, CaseContext, CaseListItem, Interview, Participation, Report } from "./types";
import "./style.css";

export const participationLabels: Record<Participation, string> = {
  invited: "Pendiente de respuesta", accepted: "Aceptó participar", declined: "Rechazó la invitación",
  expired: "Invitación vencida", withdrawn: "Participación retirada",
};
export const outcomeOptions = [
  { value: "next_round", label: "Pasó a otra ronda" }, { value: "offer", label: "Recibió una oferta" },
  { value: "hired", label: "Fue contratado" },
];
export const findingOptions = [
  { value: "meets", label: "Cumple" }, { value: "partially_meets", label: "Cumple parcialmente" },
  { value: "does_not_meet", label: "No cumple" }, { value: "pending", label: "Por confirmar" },
];
export const recommendationOptions = [
  { value: "advance", label: "Avanzar a la siguiente ronda" },
  { value: "clarify", label: "Aclarar puntos antes de avanzar" },
  { value: "do_not_advance", label: "Cerrar la evaluación para esta vacante" },
];
export const currencyOptions = ["EUR", "USD", "MXN", "CAD", "GBP"].map((currency) => ({ value: currency, label: currency }));
const utcDate = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: "UTC" });
export const dateLabel = (value: string) => utcDate.format(new Date(value.length === 10 ? value + "T12:00:00Z" : value));
export const optionLabel = (items: readonly { value: string; label: string }[], value: string) =>
  items.find((item) => item.value === value)?.label ?? value;
export function moneyLabel(value: number, currency: string) {
  const format = new Intl.NumberFormat("es", { style: "currency", currency, currencyDisplay: "code" });
  return format.format(value / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
function stageLabel(item: CaseContext, billing?: Billing, interview?: Interview | null) {
  if (item.caseStatus === "cancelled") return "Cancelada";
  if (item.caseStatus === "delivered") return "Informe entregado";
  if (item.participation === "declined" || item.participation === "expired" || item.participation === "withdrawn") return participationLabels[item.participation];
  if (interview?.status === "completed") return "Informe en preparación";
  if (interview?.status === "change_requested") return "Cambio de cita solicitado";
  if (interview?.status === "scheduled") return "Entrevista agendada";
  if (billing?.payment?.status === "paid") return "Pago registrado";
  if (billing?.payment?.status === "requested") return "Pago pendiente";
  if (billing?.offer && !billing.offer.approvedAt) return "Propuesta por aprobar";
  return item.participation === "accepted" ? "Participación confirmada" : "Consentimiento pendiente";
}

export function Panel({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return <Card className="ev-panel" aria-labelledby={id}>
    <CardHeader className="ev-panel-head"><h2 id={id}>{title}</h2>{aside}</CardHeader>
    {children}
  </Card>;
}
export function Actions({ children }: { children: ReactNode }) {
  return <div className="ev-actions">{children}</div>;
}
export function EvaluationFrame({ title, subtitle, item, billing, interview, organization, single, children }: {
  title: string; subtitle?: string; item?: CaseContext; billing?: Billing; interview?: Interview | null;
  organization?: WorkspaceOrganization; single?: boolean; children: ReactNode;
}) {
  const { pathname, search } = useLocation();
  const area = isAdminLocation(pathname) ? "admin" : organization ? "company" : pathname.startsWith("/perfil") ? "account" : null;
  const parent = organization && new URLSearchParams(search).get("nueva") === "1"
    ? { label: "Evaluaciones", to: `/organizaciones/${organization.id}/evaluaciones` } : undefined;
  const status = item && stageLabel(item, billing, interview);
  const stages = item && billing && [
    ["Solicitud", "Registrada"],
    ["Propuesta y consentimiento", `${billing.offer?.approvedAt ? "Tarifa aprobada" : "Tarifa por aprobar"} · ${participationLabels[item.participation]}`],
    ["Pago", billing.payment?.paidAt ? "Registrado" : billing.payment ? "Factura solicitada" : "Pendiente"],
    ["Entrevista", interview?.status === "completed" ? "Completada" : interview ? "Agendada" : "Por agendar"],
    ["Informe", item.caseStatus === "delivered" ? "Entregado" : "Pendiente"],
  ];
  const step = item?.caseStatus === "delivered" ? 5 : interview?.status === "completed" ? 4 : billing?.payment?.paidAt ? 3 : billing?.payment ? 2 : 1;
  const overview = stages && <div className="ev-overview">
    <h2>Recorrido del caso</h2>
    <ol className="ev-trail">
      {stages.map(([name, detail], index) => <li key={name} aria-current={index === step && item?.caseStatus === "open" ? "step" : undefined}
        data-state={index < step ? "done" : index === step && item?.caseStatus === "open" ? "current" : "waiting"}>
        <span className="ev-trail-marker" aria-hidden="true">{index < step ? <Icon name="check" /> : index + 1}</span>
        <div><strong>{name}</strong><small>{detail}</small></div>
      </li>)}
    </ol>
    {!!item?.criteria.length && <div className="ev-summary"><h3>Qué se revisa</h3><ul>{item.criteria.map((criterion) => <li key={criterion.id}>{criterion.text}</li>)}</ul></div>}
  </div>;

  const content = <section className={area ? "shell talento-ui ev-frame" : "shell talento-ui ev-frame ev-frame-public"}>
    <title>{`${title} | Talento Cubano`}</title>
    <PageTrail title={title} parent={parent} />
    <header className="ev-hero">
      <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {status && <span className="ev-status" role="status">{status}</span>}
    </header>
    <div className={`ev-workspace ${overview && !single ? "" : "ev-workspace-single"}`}>
      {overview && !single && <>
        <aside className="ev-sidebar" aria-label="Resumen del caso">{overview}</aside>
        <details className="ev-mobile-summary"><summary>Recorrido del caso</summary>{overview}</details>
      </>}
      <div className="ev-main">{children}</div>
    </div>
  </section>;
  return area ? <Workspace area={area} organization={organization}>{content}</Workspace> : content;
}

export function ErrorNotice({ message }: { message?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (message) ref.current?.focus(); }, [message]);
  return message ? <div className="ev-action-error" tabIndex={-1} ref={ref}><Notice tone="error">{message}</Notice></div> : null;
}

export function CaseList({ items, base }: { items: CaseListItem[]; base: string }) {
  if (!items.length) return <p>Todavía no hay evaluaciones.</p>;
  return <ul className="ev-case-list">{items.map((item) => <li key={item.id}>
    <div><strong>{item.vacancyTitle}</strong><span className="ev-reference">{item.candidateName || item.companyName}</span></div>
    <Actions><Badge tone={item.caseStatus === "delivered" ? "success" : "neutral"}>
      {item.caseStatus === "delivered" ? "Informe entregado" : item.caseStatus === "cancelled" ? "Cancelada" : item.participation ? participationLabels[item.participation] : "Abierta"}
    </Badge>
      <ActionLink to={`${base}/${item.id}`}>Abrir evaluación</ActionLink></Actions>
  </li>)}</ul>;
}

export function DecisionForm({ label, intent, version, seed, children, secondary, submit }: {
  label: string; intent: string; version?: number; seed: string; children?: ReactNode; secondary?: boolean; submit: string;
}) {
  return <Form method="post" aria-label={label} className="ev-form">
    <input type="hidden" name="intent" value={intent} />
    <input type="hidden" name="key" value={seed + "-" + intent} />
    {version !== undefined && <input type="hidden" name="version" value={version} />}
    {children}
    <Actions><SubmitButton variant={secondary ? "secondary" : "primary"}>{submit}</SubmitButton></Actions>
  </Form>;
}

export function Proposal({ billing }: { billing: Billing }) {
  const { offer } = billing;
  if (!offer) return <p>Talento Cubano revisará el alcance y preparará una propuesta.</p>;
  return <>
    <div className="ev-quote">
      <div><span>Tarifa de la evaluación</span><strong>{moneyLabel(offer.amountMinor, offer.currency)}</strong></div>
      <div><span>Fecha objetivo de entrega</span><strong>{dateLabel(offer.deliveryTarget)}</strong></div>
    </div>
    <p>{offer.scope}</p>
  </>;
}

export function InterviewDetails({ interview, showLink = false }: { interview: Interview; showLink?: boolean }) {
  const start = new Date(interview.startsAt);
  const date = new Intl.DateTimeFormat("es", { dateStyle: "long", timeZone: interview.timeZone }).format(start);
  const time = new Intl.DateTimeFormat("es", {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: interview.timeZone,
  }).format(start);
  const when = `${date} a las ${time}`;
  return <>
    <dl className="ev-details">
      <div><dt>Fecha y hora de referencia</dt><dd><time dateTime={interview.startsAt}>{when}</time></dd></div>
      <div><dt>Zona horaria</dt><dd>{interview.timeZone}</dd></div>
    </dl>
    {showLink && interview.meetingUrl && interview.status === "scheduled" && <p><a href={interview.meetingUrl} rel="noreferrer" target="_blank">Abrir enlace de la entrevista</a></p>}
  </>;
}

export function PublishedReport({ report, item }: { report: Report; item: CaseContext }) {
  return <Panel title="Informe de evaluación" aside={<Badge tone="success">Entregado</Badge>}>
    <div className="ev-recommendation"><p>Recomendación de Talento Cubano</p><strong>{optionLabel(recommendationOptions, report.recommendation)}</strong></div>
    {!!report.amendments?.length && <div>
      <h3>Rectificaciones publicadas</h3>
      <ul className="ev-list">{report.amendments.map((entry, index) => <li key={index}>
        <time dateTime={entry.recordedAt}>{dateLabel(entry.recordedAt)}</time><p>{entry.text}</p>
      </li>)}</ul>
    </div>}
    <h3>Evidencia por criterio</h3>
    <ul className="ev-findings">{report.findings.map((finding) => <li key={finding.criterionId}>
      <div><strong>{item.criteria.find((criterion) => criterion.id === finding.criterionId)?.text ?? "Criterio de la vacante"}</strong>
        <Badge tone={finding.status === "supported" && finding.rating === "meets" ? "success" : "muted"}>
          {optionLabel(findingOptions, finding.status === "pending" ? "pending" : finding.rating)}
        </Badge></div>
      <p>{finding.status === "pending" ? finding.detail : finding.evidence}</p>
    </li>)}</ul>
    <div className="ev-grid ev-report-notes">
      <section><h3>Fortalezas</h3><ul>{report.strengths.map((value, index) => <li key={index}>{value}</li>)}</ul></section>
      <section><h3>Incertidumbres</h3><ul>{report.uncertainties.map((value, index) => <li key={index}>{value}</li>)}</ul></section>
    </div>
  </Panel>;
}
