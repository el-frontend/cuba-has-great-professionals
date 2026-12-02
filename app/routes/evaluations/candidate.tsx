import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Badge, Button, Notice, TextAreaField, TextField } from "../../components/ui";
import type { Route } from "./+types/candidate";
import { ActionLink, FormSelect } from "../employer/ui";
import { candidateApi, CandidateApiError, candidateRequest } from "./candidate-client";
import { RecoverEvaluation } from "./invitation";
import { candidateHeaders, view } from "./shared.server";
import { Actions, ErrorNotice, EvaluationFrame, InterviewDetails, Panel } from "./ui";
import type { CaseContext, Interview, Material, PrivacyRequest, Receipt, ReviewableFact } from "./types";

type CandidateView = CaseContext & { canLinkAccount: boolean };
type PrivateCase = { item: CandidateView; interview: Interview | null; materials: Material[]; facts: ReviewableFact[]; privacy: PrivacyRequest[] };
type Run = (action: string, values?: Record<string, unknown>) => Promise<boolean>;

export const headers = () => candidateHeaders;
export function loader({ params }: Route.LoaderArgs) { return view({ caseId: params.caseId }, candidateHeaders); }

async function readCase(path: string): Promise<PrivateCase> {
  const item = await candidateRequest<CandidateView>(path);
  const [interview, materials, facts, privacy] = await Promise.all([
    item.participation === "accepted" || item.participation === "withdrawn"
      ? candidateRequest<{ interview: Interview | null }>(`${path}/entrevista`) : null,
    item.participation === "accepted" && item.caseStatus !== "cancelled"
      ? candidateRequest<{ items: Material[] }>(`${path}/materiales`) : null,
    item.caseStatus === "delivered" ? candidateRequest<{ items: ReviewableFact[] }>(`${path}/hechos`) : null,
    candidateRequest<{ items: PrivacyRequest[] }>(`${path}/privacidad`),
  ]);
  return { item, interview: interview?.interview ?? null,
    materials: materials?.items ?? [], facts: facts?.items ?? [], privacy: privacy.items };
}

function Evidence({ data, path, pending, onChange }: {
  data: PrivateCase; path: string; pending: boolean; onChange: (body: FormData | Record<string, unknown>) => Promise<boolean>;
}) {
  const [kind, setKind] = useState("pdf");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = kind === "pdf" ? form : kind === "reference" ? { kind, url: form.get("url") }
      : kind === "text" ? { kind, text: form.get("text") } : { kind: "cv" };
    const current = event.currentTarget;
    void onChange(body).then((success) => { if (success) current.reset(); });
  }
  return <Panel title="Evidencia para la entrevista" aside={<Badge>Acceso del evaluador</Badge>}>
    <p>Comparte material sobre tu trabajo para esta evaluación.</p>
    {!!data.materials.length && <ul className="ev-list">{data.materials.map((entry) => <li key={entry.id}>
      {entry.text || (entry.url ? <a href={entry.url} target="_blank" rel="noreferrer noopener">Abrir referencia</a>
        : <a href={`${path}/materiales/${encodeURIComponent(entry.id)}`}>{entry.fileName || "Descargar documento"}</a>)}
    </li>)}</ul>}
    {data.item.caseStatus === "open" && <form className="ev-form" aria-label="Compartir evidencia" onSubmit={submit}>
      <div className="ev-source-choice" role="group" aria-label="Tipo de evidencia">
        {[["pdf", "Documento PDF"], ["reference", "Enlace"], ["text", "Texto"],
          ...(!data.item.canLinkAccount ? [["cv", "Copia de mi CV"]] : [])].map(([value, label]) =>
          <Button key={value} variant="secondary" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</Button>)}
      </div>
      {kind === "pdf" && <TextField type="file" label="Documento PDF" name="file" accept="application/pdf,.pdf" required description="Hasta 5 MiB." />}
      {kind === "reference" && <TextField type="url" label="Enlace de referencia" name="url" placeholder="https://…" maxLength={2000} required />}
      {kind === "text" && <TextAreaField label="Texto de la evidencia" name="text" maxLength={5000} required />}
      {kind === "cv" && <p>Se comparte una copia de tu CV con el evaluador de este caso.</p>}
      <Actions><Button type="submit" variant="secondary" disabled={pending}>Compartir evidencia</Button></Actions>
    </form>}
  </Panel>;
}

function Privacy({ data, run, pending }: { data: PrivateCase; run: Run; pending: boolean }) {
  function submit(kind: "correction" | "deletion", event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run("privacidad", kind === "correction"
      ? { kind, reason: form.get("reason"), factId: form.get("factId") }
      : { kind, reason: form.get("reason"), scope: form.get("scope") });
  }
  return <>
    {!!data.facts.length && <Panel title="Revisa los hechos de tu experiencia">
      <ul className="ev-list">{data.facts.map((fact) => <li key={fact.factId}>{fact.text}</li>)}</ul>
      <form className="ev-form" aria-label="Pedir corrección" onSubmit={(event) => submit("correction", event)}>
        <FormSelect label="Hecho a corregir" name="factId" initialValue={data.facts[0].factId}
          options={data.facts.map((fact) => ({ value: fact.factId, label: fact.text }))} />
        <TextAreaField label="¿Qué dato debemos corregir?" name="reason" required maxLength={2000} />
        <Actions><Button type="submit" variant="secondary" disabled={pending}>Pedir corrección</Button></Actions>
      </form>
    </Panel>}
    <Panel title="Privacidad del caso">
      {!!data.privacy.length && <ul className="ev-list">{data.privacy.map((request) => (
        <li key={request.id}>{request.kind === "correction" ? "Solicitud de corrección"
          : request.scope === "case" ? "Eliminación de datos de la evaluación" : "Eliminación de materiales compartidos"}
          {" "}<Badge tone={request.status === "accepted" ? "success" : "muted"}>
            {request.status === "accepted" ? "Aceptada" : request.status === "denied" ? "Denegada" : "Pendiente"}
          </Badge>{request.resolutionNote && <p>{request.resolutionNote}</p>}</li>
      ))}</ul>}
      {!data.privacy.some((item) => item.kind === "deletion" && item.status === "pending") && <details>
        <summary>Solicitar eliminación</summary>
        <form className="ev-form" aria-label="Solicitar eliminación" onSubmit={(event) => submit("deletion", event)}>
          <FormSelect label="Qué quieres eliminar" name="scope" initialValue="materials"
            options={[{ value: "materials", label: "Materiales que compartí" }, { value: "case", label: "Mis datos en toda la evaluación" }]} />
          <p>Si Talento Cubano aprueba la eliminación de todos tus datos del caso, se retirarán el informe y tu acceso a la evaluación.</p>
          <TextAreaField label="Motivo de la solicitud" name="reason" required maxLength={2000} />
          <Actions><Button type="submit" variant="secondary" disabled={pending}>Solicitar eliminación</Button></Actions>
        </form>
      </details>}
    </Panel>
  </>;
}

export default function Candidate({ loaderData }: Route.ComponentProps) {
  const { caseId } = loaderData;
  const path = candidateApi(caseId);
  const [details, setDetails] = useState<PrivateCase | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const running = useRef(false);
  const memoryKeys = useRef(new Map<string, string>());

  useEffect(() => {
    let current = true;
    setDetails(null);
    setResult("");
    setError("");
    setLoading(true);
    void readCase(path).then((value) => { if (current) setDetails(value); }).catch((failure) => {
      if (current && !(failure instanceof CandidateApiError && [401, 404].includes(failure.status)))
        setError("No pudimos consultar la evaluación. Vuelve a intentarlo.");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [path]);

  function keyFor(intent: string, version: number) {
    const scope = `evaluation-attempt:${caseId}:${version}:${intent}`;
    let key = memoryKeys.current.get(scope);
    if (!key) {
      try { key = sessionStorage.getItem(scope) ?? undefined; }
      catch { /* La clave se conserva en memoria. */ }
    }
    if (!key) key = crypto.randomUUID();
    memoryKeys.current.set(scope, key);
    try { sessionStorage.setItem(scope, key); } catch { /* La clave se conserva en memoria. */ }
    return { key, scope };
  }

  async function run(action: string, values: Record<string, unknown> = {}) {
    if (!details || running.current) return false;
    running.current = true;
    setPending(true);
    setError("");
    setResult("");
    const intent = action === "respuesta" ? `${action}-${values.response}` : action;
    const { key, scope } = keyFor(intent, details.item.version);
    try {
      await candidateRequest<Receipt>(`${path}/${action}`, { ...values, expectedVersion: details.item.version }, key);
      await refreshAfterAction();
      memoryKeys.current.delete(scope);
      try { sessionStorage.removeItem(scope); } catch { /* La acción ya está confirmada. */ }
      setResult(action === "respuesta" && values.response === "accept" ? "Aceptaste participar." :
        action === "respuesta" ? "Rechazaste la invitación." : action === "retirar" ? "Retiraste tu participación."
          : action === "entrevista/reagendar" ? "Solicitaste un cambio de cita." : "Guardaste tu solicitud.");
      return true;
    } catch (failure) {
      setError(failure instanceof CandidateApiError ? failure.message : "No recibimos confirmación. Puedes reintentar la misma acción.");
      return false;
    } finally { running.current = false; setPending(false); }
  }

  async function refreshAfterAction() {
    try { setDetails(await readCase(path)); }
    catch (failure) {
      if (failure instanceof CandidateApiError && [401, 404].includes(failure.status)) setDetails(null);
      else throw failure;
    }
  }

  async function share(body: Record<string, unknown> | FormData) {
    if (running.current) return false;
    running.current = true;
    setPending(true);
    setError("");
    setResult("");
    try {
      await candidateRequest(`${path}/materiales`, body);
      await refreshAfterAction();
      setResult("Compartiste la evidencia con el evaluador.");
      return true;
    } catch (failure) {
      setError(failure instanceof CandidateApiError ? failure.message : "No pudimos confirmar la carga.");
      return false;
    } finally { setPending(false); running.current = false; }
  }

  if (!details) return <EvaluationFrame title="Tu evaluación" single>
    {result && <Notice tone="success">{result}</Notice>}
    <ErrorNotice message={error} />
    {loading ? <Notice>Consultando el acceso a tu evaluación.</Notice> : <>
      <RecoverEvaluation caseId={caseId} />
      <Actions><ActionLink to="/cuenta">Entrar con mi cuenta</ActionLink></Actions>
    </>}
  </EvaluationFrame>;
  const { item, interview } = details;
  const open = item.caseStatus === "open";
  return <EvaluationFrame title="Tu evaluación" subtitle={`${item.vacancy.title} · ${item.companyName}`} item={item} interview={interview} single>
    {result && <Notice tone="success">{result}</Notice>}
    <ErrorNotice message={error} />
    {open && item.participation === "invited" && <Panel title="Decide si quieres participar">
      <p>{item.companyName} pidió a Talento Cubano que revise tu experiencia y converse contigo para esta vacante.</p>
      {item.vacancy.responsibilities && <p>{item.vacancy.responsibilities}</p>}
      <dl className="ev-details">
        <div><dt>Para qué se usa</dt><dd>Evaluar el encaje de tu experiencia con esta vacante.</dd></div>
        <div><dt>Quién ve qué</dt><dd>El evaluador revisa lo que compartas. La empresa recibe el informe del caso.</dd></div>
      </dl>
      <Actions><Button disabled={pending} onClick={() => void run("respuesta", { response: "accept" })}>Acepto participar</Button>
        <Button variant="secondary" disabled={pending} onClick={() => void run("respuesta", { response: "decline" })}>Rechazar invitación</Button></Actions>
    </Panel>}
    {open && item.participation === "expired" && <Panel title="La invitación venció">
      <p>Talento Cubano puede reenviar el acceso para esta vacante.</p>
    </Panel>}
    {item.caseStatus === "cancelled" && <Panel title="Evaluación cancelada"><p>Este caso está cerrado.</p></Panel>}
    {item.participation === "withdrawn" && <Notice>La evaluación se detuvo y el acceso del evaluador a tus materiales quedó revocado.</Notice>}
    {item.participation === "declined" && <Notice>Rechazaste participar. Puedes revisar las opciones de privacidad.</Notice>}
    {item.caseStatus === "delivered" && <Privacy data={details} run={run} pending={pending} />}
    {interview && <Panel title="Tu entrevista" aside={<Badge>{interview.status === "completed" ? "Completada"
      : interview.status === "change_requested" ? "Cambio solicitado" : interview.status === "cancelled" ? "Cancelada" : "Confirmada"}</Badge>}>
      <InterviewDetails interview={interview} showLink={open && item.participation === "accepted"} />
      {open && item.participation === "accepted" && interview.status === "scheduled" &&
        <Actions><Button variant="secondary" disabled={pending} onClick={() => void run("entrevista/reagendar")}>Pedir cambio de cita</Button></Actions>}
    </Panel>}
    {item.participation === "accepted" && item.caseStatus !== "cancelled" &&
      <Evidence data={details} path={path} pending={pending} onChange={share} />}
    {open && item.participation === "accepted" && <details className="ev-panel"><summary>Retirar mi participación</summary>
      <p>La evaluación se detendrá y el evaluador perderá acceso a los materiales de esta entrevista.</p>
      <Actions><Button variant="secondary" disabled={pending} onClick={() => void run("retirar")}>Confirmar retiro</Button></Actions>
    </details>}
    {item.canLinkAccount && <Panel title="Vincular a mi cuenta">
      <p>Si ya tienes una cuenta con el mismo correo verificado, puedes guardar esta evaluación en tu área privada.</p>
      <Actions><ActionLink to="/cuenta" target="_blank" rel="noreferrer noopener">Abrir mi cuenta</ActionLink>
        <Button variant="secondary" disabled={pending} onClick={() => void run("vincular")}>Vincular evaluación</Button></Actions>
    </Panel>}
    {item.caseStatus !== "delivered" && item.participation !== "invited" && <Privacy data={details} run={run} pending={pending} />}
  </EvaluationFrame>;
}
