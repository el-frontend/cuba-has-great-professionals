import { useEffect, useRef } from "react";
import { Form } from "react-router";
import { Badge, EmptyState, Notice, TextAreaField, TextField } from "../../components/ui";
import type { OrganizationMembership } from "../../../workers/modules/companies/organizations";
import type { Vacancy } from "../../../workers/modules/companies/vacancies";
import type { SearchProfile } from "../../../workers/modules/profiles/model";
import type { Route } from "./+types/company";
import { ActionLink, EmployerNav, FormSelect, SubmitButton } from "../employer/ui";
import { api, apiError, command, evaluationHeaders, fail, field, form, lines, next, optional, session, view } from "./shared.server";
import { Actions, CaseList, DecisionForm, ErrorNotice, EvaluationFrame, InterviewDetails, outcomeOptions, Panel, participationLabels, Proposal, PublishedReport } from "./ui";
import type { Billing, CompanyCase, Interview, Receipt, Report } from "./types";

const documentBase = (org: string) => `/organizaciones/${encodeURIComponent(org)}/evaluaciones`;
const apiBase = (org: string) => `/empresas/${encodeURIComponent(org)}/evaluaciones`;
const segment = (id: string) => encodeURIComponent(id);

export const headers = () => evaluationHeaders;
export { EmployerErrorPage as ErrorBoundary } from "../employer/ui";

export async function loader(args: Route.LoaderArgs) {
  await session(args);
  const { orgId, caseId } = args.params;
  const query = new URL(args.request.url).searchParams;
  const base = apiBase(orgId);
  const seed = crypto.randomUUID();
  try {
    const { organization } = await api<{ organization: OrganizationMembership }>(args, `/empresas/${segment(orgId)}`);
    if (organization.status !== "verified") return next(`/organizaciones/${segment(orgId)}`);
    if (caseId) {
      const path = `${base}/${segment(caseId)}`;
      const item = await api<CompanyCase>(args, path);
      const [billing, interviewResult, report, outcomes] = await Promise.all([
        api<Billing>(args, `${path}/propuesta`),
        api<{ interview: Interview | null }>(args, `${path}/entrevista`),
        item.caseStatus === "delivered" ? optional(api<Report>(args, `${path}/informe`)) : null,
        item.caseStatus === "delivered" ? api<{ items: { outcome: string; recordedAt: string }[] }>(args, `${path}/resultados`) : null,
      ]);
      return view({ mode: "case" as const, organization, item, billing, interview: interviewResult.interview, report,
        outcomes: outcomes?.items ?? [], seed });
    }
    const profileId = query.get("perfil");
    if (profileId || query.has("nueva")) {
      const [vacancies, match] = await Promise.all([
        api<{ items: Vacancy[] }>(args, `/empresas/${segment(orgId)}/vacantes`),
        profileId ? api<{ profile: SearchProfile }>(args, `/empresas/${segment(orgId)}/talento/${segment(profileId)}`) : null,
      ]);
      const active = vacancies.items.filter((item) => item.status === "active");
      return view({ mode: "new" as const, organization, vacancies: active, profile: match?.profile ?? null,
        vacancyId: active.find((item) => item.id === query.get("vacante"))?.id ?? "", seed });
    }
    const { items } = await api<{ items: CompanyCase[] }>(args, base);
    return view({ mode: "list" as const, organization, items });
  } catch (error) { throw apiError(error); }
}

export async function action(args: Route.ActionArgs) {
  await session(args);
  const incoming = await form(args);
  const intent = field(incoming, "intent");
  const { orgId, caseId } = args.params;
  const base = apiBase(orgId), path = documentBase(orgId);
  try {
    if (!caseId && intent === "create") {
      const profileId = field(incoming, "profileId");
      const candidate = profileId ? { origin: "profile", profileId } : {
        origin: "external", email: field(incoming, "email"),
        name: field(incoming, "name") || undefined, referenceUrl: field(incoming, "referenceUrl") || undefined,
      };
      const created = await api<Receipt>(args, base, "POST", {
        candidate, vacancyId: field(incoming, "vacancyId"), questions: lines(field(incoming, "questions")),
      }, field(incoming, "key"));
      return next(`${path}/${segment(created.caseId)}`);
    }
    const request = command(incoming);
    if (!caseId || !request) return fail("Vuelve a cargar la evaluación.");
    const target = `${base}/${segment(caseId)}`;
    switch (intent) {
      case "approve":
        await api(args, `${target}/aprobacion`, "POST", { ...request.body, offerVersion: Number(field(incoming, "offerVersion")) }, request.key);
        break;
      case "cancel":
        await api(args, `${target}/cancelar`, "POST", { ...request.body, reason: field(incoming, "reason") }, request.key);
        break;
      case "outcome":
        await api(args, `${target}/resultados`, "POST", { ...request.body, outcome: field(incoming, "outcome") }, request.key);
        break;
      default: return fail("Elige una acción válida.");
    }
    return next(`${path}/${segment(caseId)}`);
  } catch (error) { return apiError(error); }
}

function RequestForm({ vacancies, seed, profile, vacancyId, storageKey }: {
  vacancies: Vacancy[]; seed: string; profile: SearchProfile | null; vacancyId: string; storageKey: string;
}) {
  const submitKey = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      if (submitKey.current) submitKey.current.value = sessionStorage.getItem(storageKey) ?? seed;
    } catch { /* El envío sigue disponible sin almacenamiento local. */ }
  }, [seed, storageKey]);
  return <Form method="post" className="ev-form" aria-label="Datos de la solicitud" onSubmit={() => {
    try { if (submitKey.current) sessionStorage.setItem(storageKey, submitKey.current.value); }
    catch { /* Solo se conserva la clave del intento. */ }
  }}>
    <input type="hidden" name="intent" value="create" />
    <input type="hidden" name="key" defaultValue={seed} ref={submitKey} />
    <FormSelect label="Vacante activa" name="vacancyId" initialValue={vacancyId} required
      options={[{ value: "", label: "Selecciona una vacante" }, ...vacancies.map((item) => ({ value: item.id, label: item.title }))]} />
    {profile ? <>
      <input type="hidden" name="profileId" value={profile.id} />
      <div className="ev-person">
        <span className="ev-initials" aria-hidden="true">{profile.displayName.split(" ").slice(0, 2).map((part) => part[0]).join("")}</span>
        <div><strong>{profile.displayName}</strong><p>{profile.primaryRole}</p></div>
      </div>
    </> : <fieldset>
      <legend>Candidato externo</legend>
      <div className="ev-grid">
        <TextField label="Nombre (opcional)" name="name" maxLength={120} />
        <TextField label="Correo del candidato" name="email" type="email" required maxLength={254} />
      </div>
      <TextField label="Enlace de referencia (opcional)" name="referenceUrl" type="url" maxLength={1000} placeholder="https://…" />
    </fieldset>}
    <TextAreaField label="¿Qué quieres que comprobemos?" name="questions" required maxLength={2500}
      description="Escribe una pregunta por línea. Se añadirán a los criterios de la vacante." />
    <Actions><SubmitButton>Solicitar evaluación</SubmitButton></Actions>
  </Form>;
}

export default function CompanyEvaluation({ loaderData, actionData }: Route.ComponentProps) {
  const { organization, mode } = loaderData;
  const base = documentBase(organization.id);
  const storageKey = `evaluation-create:${organization.id}`;
  useEffect(() => {
    if (mode !== "case") return;
    try { sessionStorage.removeItem(storageKey); } catch { /* La lectura del caso no depende del almacenamiento. */ }
  }, [mode, storageKey]);
  const nav = <EmployerNav orgId={organization.id} name={organization.name} />;
  if (mode === "list") return <EvaluationFrame title="Evaluaciones" subtitle={organization.name} nav={nav} single>
    <Panel title="Solicitudes de la empresa">
      <CaseList base={base} items={loaderData.items.map((item) => ({
        ...item, vacancyTitle: item.vacancy.title, candidateName: item.candidate.name,
      }))} />
      <Actions><ActionLink variant="primary" to={`${base}?nueva=1`}>Nueva evaluación</ActionLink>
        <ActionLink to={`/organizaciones/${organization.id}/talento`}>Elegir un perfil</ActionLink></Actions>
    </Panel>
  </EvaluationFrame>;
  if (mode === "new") return <EvaluationFrame title="Nueva evaluación"
    subtitle="Pide a ElFrontend una entrevista y una recomendación para una vacante." nav={nav} single>
    <ErrorNotice message={actionData?.message} />
    <Panel title="Datos de la solicitud">
      {loaderData.vacancies.length === 0 ? <EmptyState title="Hace falta una vacante activa"
        description="Activa la vacante para elegir qué quieres comprobar en la entrevista."
        action={<ActionLink to={`/organizaciones/${organization.id}/vacantes`}>Gestionar vacantes</ActionLink>} />
        : loaderData.profile && !loaderData.profile.contactAllowed ? <Notice>El profesional tiene el contacto pausado.</Notice>
          : <RequestForm {...loaderData} storageKey={storageKey} />}
    </Panel>
  </EvaluationFrame>;

  const { item, billing, interview, report, outcomes, seed } = loaderData;
  const open = item.caseStatus === "open";
  const canApprove = open && !["declined", "withdrawn"].includes(item.participation);
  const owner = item.role === "owner";
  return <EvaluationFrame title={item.candidate.name ? `Evaluación de ${item.candidate.name}` : "Evaluación de candidato externo"}
    subtitle={`${item.vacancy.title} · ${item.companyName}`} item={item} billing={billing} interview={interview} nav={nav}>
    <ErrorNotice message={actionData?.message} />
    {report ? <>
      <PublishedReport report={report} item={item} />
      <Panel title="Seguimiento de la empresa">
        {!!outcomes.length && <ul className="ev-list">{outcomes.map((result) => <li key={result.outcome}>
          {outcomeOptions.find((option) => option.value === result.outcome)?.label}
        </li>)}</ul>}
        {outcomes.length < outcomeOptions.length && <DecisionForm label="Seguimiento de la empresa" version={item.version} intent="outcome" seed={seed} submit="Guardar avance">
          <FormSelect label="¿Qué pasó después del informe?" name="outcome" initialValue="" required
            options={[{ value: "", label: "Selecciona un resultado" }, ...outcomeOptions.filter((option) => !outcomes.some((result) => result.outcome === option.value))]} />
        </DecisionForm>}
      </Panel>
    </> : item.caseStatus === "delivered" ? <Panel title="Informe de evaluación"><Notice>El informe ya no está disponible.</Notice></Panel> : <>
      <Panel title="Propuesta de ElFrontend" aside={billing.offer && <Badge tone={billing.offer.approvedAt ? "success" : "neutral"}>
        Versión {billing.offer.version}{billing.offer.approvedAt && " aprobada"}</Badge>}>
        <Proposal billing={billing} />
        {canApprove && billing.offer && !billing.offer.approvedAt && (owner
          ? <DecisionForm label="Aprobar propuesta" version={item.version} intent="approve" seed={seed} submit="Aprobar propuesta">
            <input type="hidden" name="offerVersion" value={billing.offer.version} />
          </DecisionForm> : <Notice>El propietario de la organización debe aprobar la propuesta.</Notice>)}
      </Panel>
      <Panel title="Participación del candidato" aside={<Badge>{participationLabels[item.participation]}</Badge>}>
        <p>{item.candidate.origin === "profile" ? "Puede responder desde su área privada." : "La persona recibe el acceso al caso por correo."}</p>
      </Panel>
    </>}
    {(billing.payment || billing.offer?.approvedAt) && <Panel title="Factura y pago">
      <p>{billing.payment?.status === "paid" ? "Pago registrado."
        : billing.payment?.status === "refund_pending" ? "La revisión de la devolución está pendiente."
        : billing.payment?.status === "refunded" ? "ElFrontend registró la devolución."
        : billing.payment?.status === "retained" ? "ElFrontend registró la resolución del pago."
        : billing.payment?.status === "cancelled" ? "La solicitud de pago está cancelada."
        : billing.payment ? "ElFrontend gestiona el cobro mediante factura. El pago se confirma en esta evaluación."
        : "Podrás recibir la factura cuando la persona confirme su participación."}</p>
      {billing.payment?.invoiceReference && <p>Referencia de factura {billing.payment.invoiceReference}</p>}
      {billing.payment?.resolutionReason && <p>{billing.payment.resolutionReason}</p>}
    </Panel>}
    {interview && <Panel title="Entrevista" aside={<Badge>{interview.status === "completed" ? "Completada" : interview.status === "cancelled" ? "Cancelada" : "Agendada"}</Badge>}>
      <InterviewDetails interview={interview} />
    </Panel>}
    {billing.cancellation && <Panel title="Evaluación cancelada"><p>{billing.cancellation.reason}</p></Panel>}
    {owner && open && <details className="ev-panel">
      <summary>{billing.payment?.paidAt ? "Cancelar evaluación" : "Cancelar sin cobro"}</summary>
      <DecisionForm label="Cancelar evaluación" version={item.version} intent="cancel" seed={seed} submit="Confirmar cancelación" secondary>
        <TextAreaField label="Motivo de la cancelación" name="reason" required maxLength={500} />
      </DecisionForm>
    </details>}
  </EvaluationFrame>;
}
