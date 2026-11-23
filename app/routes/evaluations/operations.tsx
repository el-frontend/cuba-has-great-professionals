import { Form, useNavigation } from "react-router";
import { Badge, Notice, TextAreaField, TextField } from "../../components/ui";
import type { Route } from "./+types/operations";
import { ActionLink, FormSelect, SubmitButton } from "../employer/ui";
import { localTimeToIso, minorAmount } from "./format.server";
import { api, apiError, command, evaluationHeaders, fail, field, form, lines, next, session, view } from "./shared.server";
import { Actions, CaseList, currencyOptions, DecisionForm, ErrorNotice, EvaluationFrame, findingOptions, InterviewDetails, moneyLabel, Panel, participationLabels, Proposal, PublishedReport, recommendationOptions } from "./ui";
import type { Billing, BusinessCase, CaseListItem, Finding, Interview, Material, PrivacyRequest, Report, ReportDraft } from "./types";

const base = "/operaciones/evaluaciones";
const segments = (id: string) => encodeURIComponent(id);
type QueueItem = CaseListItem & { version: number; assigned: boolean };
type OperationsCase = BusinessCase & { candidateReferenceUrl: string | null };

export const headers = () => evaluationHeaders;
export { EmployerErrorPage as ErrorBoundary } from "../employer/ui";

export async function loader(args: Route.LoaderArgs) {
  await session(args);
  const seed = crypto.randomUUID();
  try {
    const { items } = await api<{ items: QueueItem[] }>(args, base);
    const id = args.params.caseId;
    if (!id) return view({ mode: "list" as const, items });
    const selected = items.find((item) => item.id === id);
    if (!selected || !selected.assigned) return view({ mode: "queue" as const, selected: selected ?? null, seed });

    const path = `${base}/${segments(id)}`;
    const item = await api<OperationsCase>(args, path);
    const [billing, { interview }, materials, report, privacy] = await Promise.all([
      api<Billing>(args, `${path}/propuesta`),
      api<{ interview: Interview | null }>(args, `${path}/entrevista`),
      item.participation === "accepted" ? api<{ items: Material[] }>(args, `${path}/materiales`) : null,
      api<{ draft: ReportDraft | null; internalNotes: string | null; published: Report | null }>(args, `${path}/informe`),
      api<{ items: PrivacyRequest[] }>(args, `${path}/privacidad`),
    ]);
    return view({ mode: "case" as const, item, billing, interview, materials: materials?.items ?? [], report, privacy: privacy.items, seed });
  } catch (error) { throw apiError(error); }
}

function reportForm(data: FormData, item: BusinessCase) {
  const findings: Finding[] = [];
  for (const criterion of item.criteria) {
    const rating = field(data, `rating-${criterion.id}`);
    const evidence = field(data, `evidence-${criterion.id}`);
    if (!rating || !evidence) continue;
    if (rating === "pending") findings.push({ criterionId: criterion.id, status: "pending", detail: evidence });
    else if (rating === "meets" || rating === "partially_meets" || rating === "does_not_meet")
      findings.push({ criterionId: criterion.id, status: "supported", rating, evidence });
  }
  const fact = field(data, "fact");
  const previousFactId = field(data, "factId");
  return {
    findings, strengths: lines(field(data, "strengths")), uncertainties: lines(field(data, "uncertainties")),
    recommendation: field(data, "recommendation"), reviewableFacts: fact ? [{ factId: previousFactId || item.id, text: fact }] : [],
  };
}

export async function action(args: Route.ActionArgs) {
  await session(args);
  const incoming = await form(args);
  const request = command(incoming);
  if (!args.params.caseId || !request) return fail("Vuelve a cargar la evaluación.");
  const path = `${base}/${segments(args.params.caseId)}`;
  const { body, key } = request;
  const intent = field(incoming, "intent");
  const run = (route: string, values: Record<string, unknown> = {}, method = "POST") =>
    api(args, `${path}/${route}`, method, { ...body, ...values }, key);

  try {
    switch (intent) {
      case "claim": await run("reclamar"); break;
      case "reinvite": await run("reenviar"); break;
      case "offer": {
        const currency = field(incoming, "currency");
        const amountMinor = minorAmount(field(incoming, "amount"), currency);
        if (!amountMinor) return fail("Introduce un importe válido en la moneda elegida.");
        await run("propuesta", { amountMinor, currency, scope: field(incoming, "scope"), deliveryTarget: field(incoming, "deliveryTarget") });
        break;
      }
      case "request-payment":
        await run("pago/solicitar", { invoiceReference: field(incoming, "invoiceReference") || undefined });
        break;
      case "record-payment":
        await run("pago/confirmar", { offerVersion: Number(field(incoming, "offerVersion")), paymentReference: field(incoming, "paymentReference") });
        break;
      case "cancel": await run("cancelar", { reason: field(incoming, "reason") }); break;
      case "refund":
        await run("pago/resolucion", { resolution: field(incoming, "resolution"), reason: field(incoming, "reason"), refundReference: field(incoming, "refundReference") || undefined });
        break;
      case "schedule": {
        const timeZone = field(incoming, "timeZone");
        const startsAt = localTimeToIso(field(incoming, "locallyAt"), timeZone);
        if (!startsAt) return fail("Elige una fecha y hora válida para esa zona. Si el horario cambia ese día, prueba otra hora.");
        await run("entrevista", { startsAt, timeZone, meetingUrl: field(incoming, "meetingUrl") || undefined });
        break;
      }
      case "complete": await run("entrevista/completar"); break;
      case "draft":
      case "publish": {
        const item = await api<OperationsCase>(args, path);
        const draft = reportForm(incoming, item);
        if (intent === "publish") {
          await run("informe/publicar", { draft, internalNotes: field(incoming, "internalNotes") });
        } else {
          await run("informe", { draft, internalNotes: field(incoming, "internalNotes") }, "PUT");
        }
        break;
      }
      case "privacy":
        await run(`privacidad/${segments(field(incoming, "privacyId"))}/resolver`, {
          resolution: field(incoming, "resolution"),
          resolutionNote: field(incoming, "resolutionNote"), correctedText: field(incoming, "correctedText") || undefined,
          reportAmendment: field(incoming, "reportAmendment") || undefined,
        });
        break;
      default: return fail("Elige una acción válida.");
    }
    return next(path);
  } catch (error) { return apiError(error); }
}

function QuoteEditor({ item, billing, seed }: { item: BusinessCase; billing: Billing; seed: string }) {
  const { offer } = billing;
  const editor = <DecisionForm label="Propuesta de evaluación" version={item.version} seed={seed} intent="offer"
    submit={offer ? "Enviar nueva versión" : "Enviar propuesta"}>
    <TextAreaField label="Alcance de la evaluación" name="scope" required maxLength={2000} defaultValue={offer?.scope} />
    <div className="ev-grid ev-quote-inputs">
      <TextField label="Importe" name="amount" inputMode="decimal" required
        defaultValue={offer ? offer.amountMinor / 10 ** (new Intl.NumberFormat("en", { style: "currency", currency: offer.currency }).resolvedOptions().maximumFractionDigits ?? 2) : undefined} />
      <FormSelect label="Moneda" name="currency" initialValue={offer?.currency ?? "EUR"}
        options={offer && !currencyOptions.some((entry) => entry.value === offer.currency)
          ? [...currencyOptions, { value: offer.currency, label: offer.currency }] : currencyOptions} />
      <TextField label="Fecha objetivo" name="deliveryTarget" type="date" required defaultValue={offer?.deliveryTarget} />
    </div>
    {offer && <Notice>La nueva versión requiere otra aprobación de la empresa.</Notice>}
  </DecisionForm>;
  return <Panel title="Propuesta y alcance" aside={offer && <Badge tone={offer.approvedAt ? "success" : "neutral"}>
    Versión {offer.version}{offer.approvedAt && " aprobada"}</Badge>}>
    {offer && <Proposal billing={billing} />}
    {item.caseStatus === "open" && !billing.payment &&
      (offer ? <details><summary>Editar propuesta</summary>{editor}</details> : editor)}
  </Panel>;
}

function PaymentEditor({ item, billing, seed }: { item: BusinessCase; billing: Billing; seed: string }) {
  const { offer, payment } = billing;
  const open = item.caseStatus === "open";
  return <Panel title="Factura y pago" aside={payment?.paidAt && <Badge tone="success">Pago registrado</Badge>}>
    {offer && <p>Propuesta {offer.version} · {moneyLabel(offer.amountMinor, offer.currency)}</p>}
    {payment?.invoiceReference && <p>Factura {payment.invoiceReference}</p>}
    {payment?.paymentReference && <p>Referencia del pago {payment.paymentReference}</p>}
    {!payment && (open && offer?.approvedAt && item.participation === "accepted" ?
      <DecisionForm label="Solicitar pago" seed={seed} intent="request-payment" version={item.version} submit="Solicitar pago">
        <TextField label="Referencia de factura (opcional)" name="invoiceReference" maxLength={160} />
      </DecisionForm> : <p>El pago se solicita cuando coinciden la aprobación de la empresa y el consentimiento del candidato.</p>)}
    {payment && ["requested", "cancelled"].includes(payment.status) && <DecisionForm label="Registrar pago" seed={seed} intent="record-payment"
      version={item.version} submit={payment.status === "cancelled" ? "Registrar pago tardío" : "Registrar pago"}>
      <input type="hidden" name="offerVersion" value={payment.offerVersion} />
      <TextField label="Referencia del pago" name="paymentReference" required maxLength={160} />
    </DecisionForm>}
    {payment?.status === "refund_pending" && <DecisionForm label="Resolver devolución" seed={seed} intent="refund" version={item.version} submit="Guardar resolución del pago">
      <FormSelect label="Resolución del pago" name="resolution" initialValue="refunded"
        options={[{ value: "refunded", label: "Devolución registrada" }, { value: "retained", label: "Pago retenido" }]} />
      <TextField label="Referencia de devolución" name="refundReference" maxLength={160} />
      <TextAreaField label="Motivo de la resolución" name="reason" maxLength={1000} required />
    </DecisionForm>}
    {payment?.resolutionReason && <p>{payment.resolutionReason}</p>}
  </Panel>;
}

const zones = [
  { value: "America/Havana", label: "La Habana" }, { value: "Europe/Madrid", label: "Madrid" },
  { value: "America/Mexico_City", label: "Ciudad de México" }, { value: "UTC", label: "UTC" },
];

function AgendaEditor({ item, interview, seed }: { item: BusinessCase; interview: Interview | null; seed: string }) {
  const editor = <DecisionForm label="Programar entrevista" seed={seed} intent="schedule" version={item.version}
    submit={interview ? "Confirmar nueva cita" : "Agendar entrevista"}>
    <div className="ev-grid">
      <TextField label="Fecha y hora de entrevista" name="locallyAt" type="datetime-local" required />
      <FormSelect label="Zona de referencia" name="timeZone" initialValue={interview?.timeZone ?? "America/Havana"}
        options={interview && !zones.some((zone) => zone.value === interview.timeZone)
          ? [...zones, { value: interview.timeZone, label: interview.timeZone }] : zones} />
    </div>
    <TextField label="Enlace de la entrevista (opcional)" name="meetingUrl" type="url" maxLength={1000} defaultValue={interview?.meetingUrl ?? ""} />
  </DecisionForm>;
  return <Panel title="Agenda de entrevista" aside={interview && <Badge>{interview.status === "completed" ? "Completada" : interview.status === "cancelled" ? "Cancelada" : "Agendada"}</Badge>}>
    {interview && <InterviewDetails interview={interview} showLink />}
    {interview?.status === "change_requested" && <Notice>La persona solicitó otro horario.</Notice>}
    {(!interview || interview.status === "change_requested") ? editor :
      interview.status === "scheduled" ? <>
        <DecisionForm label="Completar entrevista" seed={seed} intent="complete" version={item.version} submit="Marcar entrevista completada" />
        <details><summary>Reagendar</summary>{editor}</details>
      </> : null}
  </Panel>;
}

function ReportEditor({ item, seed, draft, internalNotes }: {
  item: BusinessCase; seed: string; draft: ReportDraft | null; internalNotes: string | null;
}) {
  const pending = useNavigation().state !== "idle";
  return <Panel title="Redactar el informe" aside={<Badge>Borrador interno</Badge>}>
    <Form method="post" className="ev-form" aria-label="Redactar el informe">
      <input type="hidden" name="version" value={item.version} />
      <input type="hidden" name="key" value={seed + "-report"} />
      {item.criteria.map((criterion, index) => {
        const finding = draft?.findings.find((entry) => entry.criterionId === criterion.id);
        return <fieldset key={criterion.id} className="ev-criterion">
          <legend>{criterion.text}</legend>
          <FormSelect label={`Resultado del criterio ${index + 1}`} name={`rating-${criterion.id}`}
            initialValue={finding?.status === "supported" ? finding.rating : finding?.status ?? ""}
            options={[{ value: "", label: "Selecciona un resultado" }, ...findingOptions]} />
          <TextAreaField label={`Evidencia o pendiente del criterio ${index + 1}`} name={`evidence-${criterion.id}`}
            maxLength={2000} defaultValue={finding?.status === "supported" ? finding.evidence : finding?.detail} />
        </fieldset>;
      })}
      <div className="ev-grid">
        <TextAreaField label="Fortalezas" name="strengths" defaultValue={draft?.strengths.join("\n")} maxLength={5000} />
        <TextAreaField label="Incertidumbres" name="uncertainties" defaultValue={draft?.uncertainties.join("\n")} maxLength={5000} />
      </div>
      {draft?.reviewableFacts[0] && <input type="hidden" name="factId" value={draft.reviewableFacts[0].factId} />}
      <TextAreaField label="Hecho que puede revisar el profesional" name="fact" defaultValue={draft?.reviewableFacts[0]?.text} maxLength={2000} />
      <TextAreaField label="Notas internas del evaluador" description="Solo las consulta el evaluador asignado." name="internalNotes" defaultValue={internalNotes ?? ""} maxLength={8000} />
      <FormSelect label="Recomendación para esta vacante" name="recommendation" initialValue={draft?.recommendation ?? ""}
        options={[{ value: "", label: "Selecciona una recomendación" }, ...recommendationOptions]} />
      <Actions>
        <SubmitButton variant="secondary" name="intent" value="draft" disabled={pending}>Guardar borrador</SubmitButton>
        <SubmitButton name="intent" value="publish" disabled={pending}>Publicar informe</SubmitButton>
      </Actions>
    </Form>
  </Panel>;
}

function MaterialList({ item, materials }: { item: BusinessCase; materials: Material[] }) {
  if (!materials.length) return <p>La persona aún no ha compartido materiales.</p>;
  return <ul className="ev-list">{materials.map((entry) => <li key={entry.id}>
    {entry.text || (entry.url ? <a href={entry.url} rel="noreferrer noopener" target="_blank">Abrir referencia</a>
      : <a href={`/api${base}/${segments(item.id)}/materiales/${segments(entry.id)}`}>{entry.fileName ?? "Descargar PDF"}</a>)}
  </li>)}</ul>;
}

export default function OperationsEvaluation({ loaderData, actionData }: Route.ComponentProps) {
  const nav = <ActionLink variant="quiet" to={base}>Volver a Evaluaciones</ActionLink>;
  if (loaderData.mode === "list") return <EvaluationFrame title="Evaluaciones de ElFrontend" single>
    <Panel title="Cola de evaluaciones"><CaseList base={base} items={loaderData.items} /></Panel>
  </EvaluationFrame>;
  if (loaderData.mode === "queue") return <EvaluationFrame title="Solicitud por asignar" nav={nav} single>
    <ErrorNotice message={actionData?.message} />
    {loaderData.selected ? <Panel title={loaderData.selected.vacancyTitle}>
      <p>{loaderData.selected.companyName}</p>
      <DecisionForm label="Tomar caso" version={loaderData.selected.version} seed={loaderData.seed} intent="claim" submit="Tomar caso" />
    </Panel> : <Notice>Este caso ya no está en tu cola.</Notice>}
  </EvaluationFrame>;
  const { item, billing, interview, materials, report, privacy, seed } = loaderData;
  const open = item.caseStatus === "open";
  const ready = open && item.participation === "accepted" && billing.payment?.status === "paid";
  return <EvaluationFrame title={item.candidate.name ? `Evaluación de ${item.candidate.name}` : "Evaluación de candidato externo"}
    subtitle={`${item.vacancy.title} · ${item.companyName}`} item={item} billing={billing} interview={interview} nav={nav}>
    <ErrorNotice message={actionData?.message} />
    {report.published && <PublishedReport report={report.published} item={item} />}
    {report.internalNotes && item.caseStatus === "delivered" && <Panel title="Notas internas"><p>{report.internalNotes}</p></Panel>}
    {open && <QuoteEditor item={item} billing={billing} seed={seed} />}
    {open && <Panel title="Consentimiento" aside={<Badge>{participationLabels[item.participation]}</Badge>}>
      {item.participation === "expired" && <DecisionForm label="Reenviar invitación" version={item.version} seed={seed} intent="reinvite" submit="Reenviar invitación" />}
      {item.participation === "accepted" && <>
        {item.candidateReferenceUrl && <p><a href={item.candidateReferenceUrl} rel="noreferrer noopener" target="_blank">Referencia compartida</a></p>}
        <MaterialList item={item} materials={materials} />
      </>}
      {item.participation === "withdrawn" && <Notice>La persona retiró su participación. Sus materiales ya no están disponibles.</Notice>}
    </Panel>}
    {(open || billing.payment) && <PaymentEditor item={item} billing={billing} seed={seed} />}
    {ready && <AgendaEditor item={item} interview={interview} seed={seed} />}
    {ready && interview?.status === "completed" && <ReportEditor item={item} seed={seed} draft={report.draft} internalNotes={report.internalNotes} />}
    {open && <details className="ev-panel"><summary>Cancelar evaluación</summary>
      <DecisionForm label="Cancelar evaluación" seed={seed} intent="cancel" version={item.version} submit="Confirmar cancelación" secondary>
        <TextAreaField label="Motivo de la cancelación" name="reason" required maxLength={500} />
      </DecisionForm>
    </details>}
    {billing.cancellation && <Panel title="Evaluación cancelada"><p>{billing.cancellation.reason}</p></Panel>}
    {!!privacy.length && <Panel title="Solicitudes de privacidad">
      {privacy.map((entry) => <div className="ev-privacy-item" key={entry.id}>
        <h3>{entry.kind === "correction" ? "Corrección de un hecho"
          : entry.scope === "case" ? "Eliminación de datos de la evaluación" : "Eliminación de materiales"}</h3>
        <p>{entry.reason}</p>
        {entry.status === "pending" ? <DecisionForm label="Resolver solicitud de privacidad" version={item.version}
          seed={seed + "-" + entry.id} intent="privacy" submit="Guardar resolución">
          <input type="hidden" name="privacyId" value={entry.id} />
          <FormSelect label="Decisión de privacidad" name="resolution" initialValue="accepted"
            options={[{ value: "accepted", label: "Aceptar solicitud" }, { value: "denied", label: "Denegar solicitud" }]} />
          {entry.kind === "correction" ? <>
            <TextAreaField label="Texto corregido para el profesional" name="correctedText" maxLength={2000} />
            <TextAreaField label="Rectificación para la empresa (opcional)" name="reportAmendment" maxLength={2000} />
          </> : entry.scope === "case" && <Notice>Al aprobar, se retirarán el informe, el acceso del candidato y sus materiales. Quedará el historial del cobro.</Notice>}
          <TextAreaField label="Respuesta a la persona" name="resolutionNote" required maxLength={2000} />
        </DecisionForm> : <p>{entry.resolutionNote}</p>}
      </div>)}
    </Panel>}
  </EvaluationFrame>;
}
