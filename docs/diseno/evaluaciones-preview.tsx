import { useId, useRef, useState } from "react";
import type { ComponentProps, FormEvent, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Badge, Button, Icon, Notice, SelectField, Sheet, TextAreaField, TextField } from "../../app/components/ui";
import "../../app/components/ui/theme.css";
import "./evaluaciones-preview.css";
import {
  candidates, caseStatus, criteriaFor, exampleCase, findings, formatDate, formatMoney, isApproved,
  isUnavailable, labelFor, outcomes, recommendations, sampleProposal, scenarios, vacancies,
} from "./evaluaciones-demo";
import type { EvaluationCase, Report } from "./evaluaciones-demo";

type Role = "company" | "candidate" | "evaluator";
type Update = (changes: Partial<EvaluationCase>, message?: string) => void;
type Workspace = { item: EvaluationCase; update: Update };

const companyName = "Estudio Marea";
const participationLabels = {
  invited: "Pendiente de respuesta",
  accepted: "Aceptó participar",
  declined: "Rechazó la invitación",
  expired: "Enlace vencido",
  withdrawn: "Retiró su participación",
};
const timeZones = [
  { value: "America/Havana", label: "La Habana · America/Havana" },
  { value: "Europe/Madrid", label: "Madrid · Europe/Madrid" },
  { value: "America/Mexico_City", label: "Ciudad de México · America/Mexico_City" },
];

function Panel({ title, children, aside, className = "" }: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section className={`ev-panel ${className}`} aria-labelledby={id}>
      <div className="ev-panel-head"><h2 id={id}>{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

function ButtonRow({ children }: { children: ReactNode }) {
  return <div className="ev-actions">{children}</div>;
}

function readForm(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

const valueOf = (form: FormData, name: string) => (form.get(name)?.toString() ?? "").trim();

function Choice({ initial = null, ...props }: Omit<ComponentProps<typeof SelectField>, "value" | "onChange"> & {
  initial?: string | null;
}) {
  const [value, setValue] = useState(initial);
  return <SelectField {...props} value={value} onChange={setValue} />;
}

function ConfirmAction({ label, title, description, onConfirm }: {
  label: string; title: string; description: string; onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button variant="quiet" ref={trigger} onClick={() => setOpen(true)}>{label}</Button>
    <Sheet title={title} description={description} open={open} returnFocus={trigger} onOpenChange={setOpen}>
      <ButtonRow>
        <Button variant="secondary" onClick={() => setOpen(false)}>Volver</Button>
        <Button onClick={() => { setOpen(false); onConfirm(); }}>{label}</Button>
      </ButtonRow>
    </Sheet>
  </>;
}

function PersonStamp({ profile }: { profile: (typeof candidates)[number] }) {
  return (
    <div className="ev-person">
      <span className="ev-initials" aria-hidden="true">{profile.label.split(" ").map((part) => part[0]).join("")}</span>
      <div><strong>{profile.label}</strong><p>{profile.detail}</p></div>
      <Badge>{profile.project}</Badge>
    </div>
  );
}

function Overview({ item }: { item: EvaluationCase }) {
  const step = item.report ? 5 : item.completed ? 4 : item.paymentRef ? 3 : item.paymentRequested ? 2 : 1;
  const stages = [
    { name: "Solicitud", detail: item.claimed ? "Asignada a ElFrontend" : "Por asignar" },
    { name: "Propuesta y consentimiento", detail: `${isApproved(item) ? "Tarifa aprobada" : "Tarifa por aprobar"} · ${participationLabels[item.participation]}` },
    { name: "Pago", detail: item.paymentRef ? "Registrado" : item.paymentRequested ? "Factura solicitada" : "Pendiente" },
    { name: "Entrevista", detail: item.completed ? "Completada" : item.appointment ? "Agendada" : "Por agendar" },
    { name: "Informe", detail: item.report ? "Entregado" : item.completed ? "En preparación" : "Pendiente" },
  ];
  return (
    <div className="ev-overview">
      <h2>Recorrido del caso</h2>
      <ol className="ev-trail">
        {stages.map(({ name, detail }, index) => (
          <li key={name} data-state={index < step ? "done" : index === step ? "current" : "waiting"}
            aria-current={index === step && !isUnavailable(item) ? "step" : undefined}>
            <span className="ev-trail-marker" aria-hidden="true">{index < step ? <Icon name="check" /> : index + 1}</span>
            <div><strong>{name}</strong><small>{detail}</small></div>
          </li>
        ))}
      </ol>
      <div className="ev-summary">
        <h3>Qué se revisa</h3>
        <ul>{criteriaFor(item).map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>
      </div>
    </div>
  );
}

function RequestForm({ create }: { create: (data: Pick<EvaluationCase, "name" | "vacancyId" | "origin" | "profile" | "email" | "reference" | "questions">) => void }) {
  const [origin, setOrigin] = useState<EvaluationCase["origin"]>("profile");
  const [profileId, setProfileId] = useState<string | null>("ana");
  const profile = candidates.find((person) => person.value === profileId);
  const [error, setError] = useState("");
  return (
    <div className="ev-content">
      <Panel title="Datos de la solicitud">
        <form className="ev-form" aria-label="Datos de la solicitud" onSubmit={(event) => {
          const form = readForm(event);
          const raw = valueOf(form, "questions");
          const vacancyId = valueOf(form, "vacancy");
          if (!vacancyId || !raw || (origin === "profile" && !profile)) {
            setError("Elige la vacante y el candidato e indica qué necesitas comprobar.");
            return;
          }
          create({
            origin, vacancyId, name: profile && origin === "profile" ? profile.label : valueOf(form, "person") || "Candidato externo",
            profile: origin === "profile" ? profile : undefined,
            email: origin === "external" ? valueOf(form, "email") : undefined,
            reference: origin === "external" ? valueOf(form, "reference") : undefined,
            questions: raw.split(/\r?\n/).map((question) => question.trim()).filter(Boolean),
          });
        }}>
          <Choice label="Vacante activa" name="vacancy" options={vacancies} initial="frontend" />
          <fieldset className="ev-source-choice">
            <legend>Origen del candidato</legend>
            <label><input type="radio" name="origin" value="profile" checked={origin === "profile"} onChange={() => setOrigin("profile")} /> Perfil de ElFrontend</label>
            <label><input type="radio" name="origin" value="external" checked={origin === "external"} onChange={() => setOrigin("external")} /> Candidato externo</label>
          </fieldset>
          {origin === "profile" ? (
            <>
              <SelectField label="Perfil visible" options={candidates} value={profileId} onChange={setProfileId} />
              {profile && <PersonStamp profile={profile} />}
            </>
          ) : (
            <div className="ev-grid">
              <TextField label="Nombre (opcional)" name="person" autoComplete="off" maxLength={120} />
              <TextField label="Correo del candidato" name="email" type="email" required maxLength={254} />
              <TextField label="Enlace de referencia (opcional)" name="reference" type="url" placeholder="https://…" maxLength={600} />
            </div>
          )}
          <TextAreaField label="¿Qué quieres que comprobemos?" name="questions" maxLength={1000} required
            description="Escribe una pregunta por línea. Se añadirán a los criterios de la vacante." />
          {error && <Notice tone="error">{error}</Notice>}
          <ButtonRow><Button type="submit">Solicitar evaluación <Icon name="arrow" /></Button></ButtonRow>
        </form>
      </Panel>
    </div>
  );
}

function ProposalSummary({ item }: { item: EvaluationCase }) {
  const proposal = item.proposal;
  if (!proposal) return <p>ElFrontend revisará el alcance y preparará una propuesta para esta vacante.</p>;
  return (
    <>
      <div className="ev-quote">
        <div><span>Tarifa de la evaluación</span><strong>{formatMoney(proposal.amount, proposal.currency)}</strong></div>
        <div><span>Fecha objetivo de entrega</span><strong>{formatDate(proposal.delivery)}</strong></div>
      </div>
      <p>{proposal.scope}</p>
    </>
  );
}

function AppointmentSummary({ item }: { item: EvaluationCase }) {
  const appointment = item.appointment;
  if (!appointment) return null;
  return (
    <dl className="ev-details">
      <div><dt>Fecha</dt><dd>{formatDate(appointment.date)}</dd></div>
      <div><dt>Hora y zona de referencia</dt><dd>{appointment.time} · {labelFor(timeZones, appointment.zone)}</dd></div>
    </dl>
  );
}

function ReportView({ item }: { item: EvaluationCase }) {
  const report = item.report;
  if (!report) return null;
  return (
    <Panel title="Informe de evaluación" aside={<Badge tone="success">Entregado</Badge>} className="ev-report">
      <div className="ev-recommendation">
        <p>Recomendación de ElFrontend</p>
        <strong>{labelFor(recommendations, report.recommendation)}</strong>
      </div>
      <h3>Evidencia por criterio</h3>
      <ul className="ev-findings">
        {criteriaFor(item).map((criterion, index) => (
          <li key={index}>
            <div><strong>{criterion}</strong><Badge tone={report.items[index].status === "meets" ? "success" : "muted"}>{labelFor(findings, report.items[index].status)}</Badge></div>
            <p>{report.items[index].note}</p>
          </li>
        ))}
      </ul>
      <div className="ev-grid ev-report-notes">
        <section><h3>Fortalezas</h3><p>{report.strengths}</p></section>
        <section><h3>Incertidumbres</h3><p>{report.uncertainties}</p></section>
      </div>
    </Panel>
  );
}

function CompanyWorkspace({ item, update, owner }: Workspace & { owner: boolean }) {
  const allowed = !isUnavailable(item);
  const approved = isApproved(item);
  return (
    <div className="ev-content">
      {item.report ? (
        <>
          <ReportView item={item} />
          <Panel title="Seguimiento de la empresa">
            <form className="ev-form" aria-label="Seguimiento" onSubmit={(event) => {
              const outcome = valueOf(readForm(event), "outcome");
              if (outcome) update({ outcome }, "Guardaste el avance de la contratación.");
            }}>
              <Choice label="¿Qué pasó después del informe?" name="outcome" options={outcomes} initial={item.outcome || null} />
              <ButtonRow><Button type="submit" variant="secondary">Guardar avance</Button></ButtonRow>
            </form>
          </Panel>
        </>
      ) : (
        <>
          <Panel title="Propuesta de ElFrontend" aside={item.proposal && <Badge tone={approved ? "success" : "neutral"}>Versión {item.proposal.version}{approved && " aprobada"}</Badge>}>
            <ProposalSummary item={item} />
            {allowed && item.proposal && !approved && (
              owner ? <ButtonRow><Button onClick={() => update({ approved: item.proposal?.version ?? null }, "Aprobaste la versión de esta propuesta.")}>Aprobar propuesta</Button></ButtonRow>
                : <Notice>El propietario de la organización debe aprobar la propuesta.</Notice>
            )}
          </Panel>
          <Panel title="Participación del candidato" aside={<Badge tone={item.participation === "accepted" ? "success" : "muted"}>{participationLabels[item.participation]}</Badge>}>
            <p>{item.origin === "profile" ? "Recibió la invitación en su área privada y por correo." : "La invitación se envió a su correo para que pueda responder."}</p>
            {item.participation === "expired" && <Notice>El evaluador puede enviarle una invitación nueva.</Notice>}
          </Panel>
          {(approved || item.paymentRef || item.refund) && (
            <Panel title="Pago" aside={<Badge tone={item.paymentRef ? "success" : "muted"}>{item.paymentRef ? "Registrado" : item.paymentRequested ? "Pendiente" : "Por solicitar"}</Badge>}>
              <p>{item.paymentRef
                ? item.refund ? `Devolución registrada por ${formatMoney(item.refund.amount, item.proposal?.currency ?? "EUR")}.` : "ElFrontend registró el pago de la factura."
                : item.paymentRequested ? "ElFrontend gestiona la factura por fuera de la plataforma y registra aquí el pago cuando lo confirma."
                : "ElFrontend solicita el pago cuando la persona acepta participar y la propuesta vigente está aprobada."}</p>
            </Panel>
          )}
          {item.appointment && <Panel title="Entrevista" aside={<Badge>{item.completed ? "Completada" : item.changeRequested ? "En revisión" : "Agendada"}</Badge>}>
            <AppointmentSummary item={item} />
          </Panel>}
          {!item.cancelled && (
            <div className="ev-foot-actions">
              {!item.paymentRef ? <ConfirmAction label="Cancelar sin cobro" title="Cancelar la evaluación"
                description="Al confirmar, se cierra la solicitud y termina el acceso de la invitación."
                onConfirm={() => update({ cancelled: true }, "Cancelaste la evaluación sin cobro.")} />
                : item.cancellationRequested ? <Notice>ElFrontend recibió la solicitud de cancelación.</Notice>
                : <ConfirmAction label="Solicitar cancelación" title="Solicitar cancelación"
                  description="ElFrontend revisará el caso y registrará el resultado."
                  onConfirm={() => update({ cancellationRequested: true }, "Enviaste la solicitud de cancelación.")} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CandidateWorkspace({ item, update }: Workspace) {
  const [change, setChange] = useState(false);
  const allowed = !isUnavailable(item);
  if (item.cancelled) return <div className="ev-content"><Panel title="Evaluación cancelada"><p>El proceso para esta vacante se cerró.</p></Panel></div>;
  if (item.participation === "expired") return (
    <div className="ev-content">
      <Panel title="La invitación venció">
        <p>El enlace para esta evaluación dejó de estar activo.</p>
        {item.reinviteRequested ? <Notice tone="success">ElFrontend recibió tu solicitud de acceso.</Notice>
          : <ButtonRow><Button onClick={() => update({ reinviteRequested: true }, "Solicitaste una invitación nueva.")}>Solicitar una invitación nueva</Button></ButtonRow>}
      </Panel>
    </div>
  );
  if (item.origin === "external" && !item.inviteOpened) return (
    <div className="ev-content">
      <Panel title="Invitación por correo">
        <p>Abre el caso desde el enlace que recibiste para consultar el propósito y decidir si quieres participar.</p>
        <ButtonRow><Button onClick={() => update({ inviteOpened: true }, "Abriste la invitación de ejemplo.")}>Abrir invitación de ejemplo <Icon name="arrow" /></Button></ButtonRow>
      </Panel>
    </div>
  );
  return (
    <div className="ev-content">
      {item.participation === "invited" && (
        <Panel title="Decide si quieres participar">
          <p>{companyName} le pidió a ElFrontend revisar tu experiencia y conversar contigo sobre esta vacante.</p>
          <dl className="ev-details">
            <div><dt>Para qué se usa</dt><dd>Preparar una recomendación para esta vacante.</dd></div>
            <div><dt>Quién ve qué</dt><dd>El evaluador revisa lo que compartas en el caso. La empresa recibe el informe de la evaluación.</dd></div>
          </dl>
          <ButtonRow>
            <Button onClick={() => update({ participation: "accepted" }, "Aceptaste participar en esta evaluación.")}>Acepto participar</Button>
            <ConfirmAction label="Rechazar invitación" title="Rechazar la invitación" description="La empresa verá que declinaste participar."
              onConfirm={() => update({ participation: "declined" }, "Rechazaste la invitación.")} />
          </ButtonRow>
        </Panel>
      )}
      {!allowed ? <Panel title={participationLabels[item.participation]}><p>Tu participación en esta evaluación terminó.</p></Panel> : null}
      {item.participation === "accepted" && (
        <>
          {!item.report && (
            <Panel title="Evidencia para la entrevista" aside={<Badge>Acceso del evaluador</Badge>}>
              <p>Comparte un PDF con el trabajo que quieras comentar en la entrevista.</p>
              {item.material && <div className="ev-file-row"><strong>{item.material}</strong><Button variant="quiet" onClick={() => update({ material: null }, "Quitaste el documento.")}>Quitar</Button></div>}
              <form className="ev-form" aria-label="Evidencia de ejemplo" onSubmit={(event) => {
                const file = readForm(event).get("material");
                if (file instanceof File && file.name) update({ material: file.name }, "Añadiste un archivo a la simulación.");
              }}>
                <TextField type="file" name="material" label="Documento PDF" accept=".pdf,application/pdf" required description="El prototipo conserva el nombre del archivo en esta pestaña." />
                <ButtonRow><Button type="submit" variant="secondary">Añadir documento de ejemplo</Button></ButtonRow>
              </form>
            </Panel>
          )}
          {item.report && (
            <Panel title="Revisa los hechos de tu experiencia" aside={<Badge tone="success">Evaluación cerrada</Badge>}>
              <p className="ev-fact">{item.report.fact}</p>
              <form className="ev-form" aria-label="Solicitar rectificación" onSubmit={(event) => {
                const detail = valueOf(readForm(event), "detail");
                if (detail) update({ privacy: [...item.privacy, { kind: "correction", detail }] }, "Enviaste la solicitud de corrección.");
                event.currentTarget.reset();
              }}>
                <TextAreaField label="¿Qué dato debemos corregir?" name="detail" required maxLength={500} />
                <ButtonRow><Button type="submit" variant="secondary">Pedir corrección</Button></ButtonRow>
              </form>
            </Panel>
          )}
          {item.appointment && <Panel title="Tu entrevista" aside={<Badge tone={item.completed ? "success" : "neutral"}>{item.completed ? "Completada" : item.changeRequested ? "Cambio solicitado" : "Confirmada"}</Badge>}>
            <AppointmentSummary item={item} />
            {!item.completed && !item.changeRequested && (
              change ? <form className="ev-form" aria-label="Pedir cambio de cita" onSubmit={(event) => {
                const reason = valueOf(readForm(event), "reason");
                if (reason) { update({ changeRequested: reason }, "Pediste un cambio de cita."); setChange(false); }
              }}>
                <TextAreaField name="reason" label="Horario alternativo o motivo" required maxLength={500} />
                <ButtonRow><Button type="submit">Enviar solicitud de cambio</Button></ButtonRow>
              </form> : <ButtonRow><Button variant="secondary" onClick={() => setChange(true)}>Pedir cambio de cita</Button></ButtonRow>
            )}
          </Panel>}
          {!item.report && <div className="ev-foot-actions">
            <ConfirmAction label="Retirar mi participación" title="Retirar mi participación"
              description="La evaluación se detiene y el evaluador pierde acceso a los materiales de esta entrevista."
              onConfirm={() => update({ participation: "withdrawn", material: null }, "Retiraste tu participación.")} />
          </div>}
        </>
      )}
      {item.participation !== "invited" && (
        <Panel title="Privacidad del caso">
          {item.privacy.length > 0 && <ul className="ev-list">{item.privacy.map((entry, index) =>
            <li key={index}>{entry.kind === "correction" ? "Solicitud de corrección" : "Solicitud de eliminación"} <Badge>{entry.resolution ? "Resuelta" : "Pendiente"}</Badge>
              {entry.resolution && <p>{entry.resolution}</p>}
            </li>,
          )}</ul>}
          {!item.privacy.some((entry) => entry.kind === "deletion") && <ButtonRow>
            <ConfirmAction label="Solicitar eliminación" title="Solicitar eliminación de materiales"
              description="ElFrontend revisará la solicitud y responderá en el área privada del caso."
              onConfirm={() => update({ privacy: [...item.privacy, { kind: "deletion", detail: "Solicita eliminar los materiales del caso." }] }, "Solicitaste la eliminación de tus materiales.")} />
          </ButtonRow>}
        </Panel>
      )}
    </div>
  );
}

function ProposalEditor({ item, update, onClose }: Workspace & { onClose: () => void }) {
  const proposal = item.proposal;
  return (
    <form className="ev-form" aria-label="Editar propuesta" onSubmit={(event) => {
      const form = readForm(event);
      const scope = valueOf(form, "scope");
      const amount = Number(valueOf(form, "amount"));
      const currency = valueOf(form, "currency");
      const delivery = valueOf(form, "delivery");
      if (!scope || !amount || !currency || !delivery) return;
      update({ proposal: { version: (proposal?.version ?? 0) + 1, scope, amount, currency, delivery },
        approved: null, paymentRequested: false }, proposal ? "Enviaste una versión nueva para aprobación." : "Enviaste la propuesta a la empresa.");
      onClose();
    }}>
      <TextAreaField label="Alcance de la evaluación" name="scope" required maxLength={1500} defaultValue={proposal?.scope} />
      <div className="ev-grid ev-quote-inputs">
        <TextField label="Importe" name="amount" type="number" min="1" max="100000" step=".01" required defaultValue={proposal?.amount} />
        <Choice label="Moneda" name="currency" initial={proposal?.currency ?? "EUR"} options={[{ value: "EUR", label: "EUR" }, { value: "USD", label: "USD" }]} />
        <TextField label="Fecha objetivo" name="delivery" type="date" required defaultValue={proposal?.delivery ?? sampleProposal.delivery} />
      </div>
      {proposal && <Notice>La empresa tendrá que aprobar la nueva versión.</Notice>}
      <ButtonRow><Button type="submit">{proposal ? "Enviar nueva versión" : "Enviar propuesta"}</Button>
        {proposal && <Button variant="quiet" onClick={onClose}>Volver</Button>}</ButtonRow>
    </form>
  );
}

function InterviewEditor({ item, update }: Workspace) {
  const [editing, setEditing] = useState(false);
  const appointment = item.appointment;
  return (
    <Panel title="Agenda de entrevista" aside={appointment && <Badge>{item.completed ? "Completada" : "Agendada"}</Badge>}>
      <AppointmentSummary item={item} />
      {item.changeRequested && <Notice>La persona pide un cambio de cita. {item.changeRequested}</Notice>}
      {!item.completed && (
        !appointment || editing || item.changeRequested ? (
          <form className="ev-form" aria-label="Programar entrevista" onSubmit={(event) => {
            const form = readForm(event);
            const date = valueOf(form, "date");
            const time = valueOf(form, "time");
            const zone = valueOf(form, "zone");
            if (!date || !time || !zone) return;
            update({ appointment: { date, time, zone }, changeRequested: "" }, appointment ? "Confirmaste una nueva cita." : "Agendaste la entrevista.");
            setEditing(false);
          }}>
            <div className="ev-grid ev-quote-inputs">
              <TextField label="Fecha de entrevista" type="date" name="date" defaultValue={appointment?.date ?? "2027-01-19"} required />
              <TextField label="Hora de entrevista" type="time" name="time" defaultValue={appointment?.time ?? "11:30"} required />
              <Choice label="Zona de referencia" name="zone" options={timeZones} initial={appointment?.zone ?? "America/Havana"} />
            </div>
            <ButtonRow><Button type="submit">{appointment ? "Confirmar nueva cita" : "Agendar entrevista"}</Button></ButtonRow>
          </form>
        ) : <ButtonRow>
          <Button onClick={() => update({ completed: true }, "La entrevista está completada. Puedes redactar el informe.")}>Marcar entrevista completada</Button>
          <Button variant="secondary" onClick={() => setEditing(true)}>Reagendar</Button>
        </ButtonRow>
      )}
    </Panel>
  );
}

function ReportEditor({ item, update }: Workspace) {
  const [error, setError] = useState("");
  const criteria = criteriaFor(item);
  return (
    <Panel title="Redactar el informe" aside={<Badge>Borrador interno</Badge>}>
      <form className="ev-form" aria-label="Redactar el informe" onSubmit={(event) => {
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const publish = submitter instanceof HTMLButtonElement && submitter.value === "publish";
        const form = readForm(event);
        const draft: Report = {
          items: criteria.map((_, index) => ({ status: valueOf(form, `rating-${index}`), note: valueOf(form, `evidence-${index}`) })),
          strengths: valueOf(form, "strengths"),
          uncertainties: valueOf(form, "uncertainties"),
          fact: valueOf(form, "fact"),
          recommendation: valueOf(form, "recommendation"),
        };
        if (!publish) {
          update({ draft }, "Guardaste el borrador.");
          setError("");
          return;
        }
        if (draft.items.some((entry) => !entry.status || !entry.note)) {
          setError("Indica el resultado y la evidencia o lo pendiente en cada criterio.");
          return;
        }
        if (!draft.strengths || !draft.uncertainties || !draft.recommendation || !draft.fact) {
          setError("Completa las fortalezas, las incertidumbres, el hecho revisable y la recomendación.");
          return;
        }
        update({ report: draft, draft: null }, "Publicaste el informe para la empresa y habilitaste la revisión de hechos para la persona.");
      }}>
        {criteria.map((criterion, index) => (
          <fieldset className="ev-criterion" key={index}>
            <legend>{criterion}</legend>
            <Choice label={`Resultado del criterio ${index + 1}`} name={`rating-${index}`} options={findings} initial={item.draft?.items[index]?.status || null} />
            <TextAreaField label={`Evidencia o pendiente del criterio ${index + 1}`} name={`evidence-${index}`}
              defaultValue={item.draft?.items[index]?.note} maxLength={1200} />
          </fieldset>
        ))}
        <div className="ev-grid">
          <TextAreaField label="Fortalezas" name="strengths" defaultValue={item.draft?.strengths} maxLength={1000} />
          <TextAreaField label="Incertidumbres" name="uncertainties" defaultValue={item.draft?.uncertainties} maxLength={1000} />
        </div>
        <TextAreaField label="Hecho que puede revisar el profesional" name="fact" defaultValue={item.draft?.fact}
          description="Incluye un dato verificable sobre su propia experiencia." maxLength={1000} />
        <Choice label="Recomendación para esta vacante" name="recommendation" options={recommendations} initial={item.draft?.recommendation || null} />
        {error && <Notice tone="error">{error}</Notice>}
        <ButtonRow>
          <Button type="submit" value="draft" variant="secondary">Guardar borrador</Button>
          <Button type="submit" value="publish">Publicar informe</Button>
        </ButtonRow>
      </form>
    </Panel>
  );
}

function EvaluatorWorkspace({ item, update }: Workspace) {
  const [editing, setEditing] = useState(false);
  const allowed = !isUnavailable(item);
  if (!item.claimed) return <div className="ev-content">
    <Panel title="Solicitud por asignar">
      <p>La empresa solicitó una evaluación para {labelFor(vacancies, item.vacancyId)}.</p>
      <ButtonRow><Button onClick={() => update({ claimed: true }, "Tomaste el caso.")}>Tomar caso</Button></ButtonRow>
    </Panel>
  </div>;

  return (
    <div className="ev-content">
      {item.report ? <ReportView item={item} /> : null}
      {!item.report && (
        <>
          {(allowed || item.participation === "expired") && <Panel title="Propuesta y alcance" aside={item.proposal && <Badge>Versión {item.proposal.version}</Badge>}>
            {editing || !item.proposal ? <ProposalEditor item={item} update={update} onClose={() => setEditing(false)} /> : <>
              <ProposalSummary item={item} />
              {!item.paymentRef && <ButtonRow><Button variant="secondary" onClick={() => setEditing(true)}>Editar propuesta</Button></ButtonRow>}
            </>}
          </Panel>}
          {!item.cancelled && <Panel title="Consentimiento" aside={<Badge tone={item.participation === "accepted" ? "success" : "muted"}>{participationLabels[item.participation]}</Badge>}>
            {item.reinviteRequested && <p>La persona pidió un enlace nuevo.</p>}
            {item.participation === "expired" && <ButtonRow>
              <Button variant="secondary" onClick={() => update({ participation: "invited", inviteOpened: false, reinviteRequested: false }, "Registraste una invitación nueva.")}>Reenviar invitación</Button>
            </ButtonRow>}
            {item.material && item.participation === "accepted" && <div className="ev-file-row"><strong>{item.material}</strong><Badge>Material autorizado</Badge></div>}
            {item.participation === "withdrawn" && <Notice>La persona retiró el permiso para acceder a los materiales.</Notice>}
          </Panel>}
          {(allowed || item.paymentRef) && <Panel title="Factura y pago" aside={<Badge tone={item.paymentRef ? "success" : "muted"}>{item.paymentRef ? "Pago registrado" : item.paymentRequested ? "Por confirmar" : "Por solicitar"}</Badge>}>
            {item.paymentRef ? (
              <dl className="ev-details"><div><dt>Referencia del pago</dt><dd>{item.paymentRef}</dd></div>
                {item.refund && <div><dt>Referencia de la devolución</dt><dd>{item.refund.ref}</dd></div>}</dl>
            ) : item.paymentRequested ? (
              <form className="ev-form" aria-label="Registrar pago" onSubmit={(event) => {
                const paymentRef = valueOf(readForm(event), "paymentRef");
                if (paymentRef) update({ paymentRef }, "Registraste el pago. Ya puedes agendar.");
              }}>
                <TextField label="Referencia del pago" name="paymentRef" placeholder="Ej. FACT-024" required maxLength={100} />
                <ButtonRow><Button type="submit">Registrar pago</Button></ButtonRow>
              </form>
            ) : isApproved(item) && item.participation === "accepted" ? (
              <>
                <p>Prepara la factura fuera de la plataforma y comparte las instrucciones con la empresa.</p>
                <ButtonRow><Button onClick={() => update({ paymentRequested: true }, "Marcaste el pago como solicitado.")}>Solicitar pago</Button></ButtonRow>
              </>
            ) : <p>Para solicitar el pago deben estar registradas la aprobación de la propuesta y la aceptación del candidato.</p>}
          </Panel>}
          {allowed && item.paymentRef && <InterviewEditor item={item} update={update} />}
          {allowed && item.completed && <ReportEditor item={item} update={update} />}
          {!item.cancelled && (item.cancellationRequested || item.participation === "withdrawn" || item.participation === "declined") && (
            <Panel title={item.cancellationRequested ? "Cancelación solicitada" : "Cerrar la evaluación"}>
              <p>{item.cancellationRequested ? "La empresa pidió cerrar el caso." : "La persona terminó su participación."}</p>
              <ButtonRow><ConfirmAction label="Confirmar cancelación" title="Cerrar el caso"
                description={item.paymentRef
                  ? "El pago queda en el historial para que puedas registrar una devolución si corresponde."
                  : "Se cerrará la solicitud sin cobrar la evaluación."}
                onConfirm={() => update({ cancelled: true }, "Confirmaste la cancelación.")} /></ButtonRow>
            </Panel>
          )}
          {item.cancelled && item.paymentRef && !item.refund && <Panel title="Registrar devolución">
            <form className="ev-form" aria-label="Registrar devolución" onSubmit={(event) => {
              const form = readForm(event);
              const ref = valueOf(form, "ref");
              const amount = Number(valueOf(form, "amount"));
              if (ref && amount) update({ refund: { ref, amount } }, "Registraste la devolución.");
            }}>
              <div className="ev-grid">
                <TextField label={`Importe devuelto (${item.proposal?.currency ?? "EUR"})`} name="amount" type="number"
                  min=".01" max={item.proposal?.amount} step=".01" required />
                <TextField label="Referencia de devolución" name="ref" required maxLength={100} />
              </div>
              <ButtonRow><Button type="submit">Guardar devolución</Button></ButtonRow>
            </form>
          </Panel>}
        </>
      )}
      {item.privacy.length > 0 && <Panel title="Solicitudes de privacidad">
        {item.privacy.map((entry, index) => (
          <div className="ev-privacy-item" key={index}>
            <h3>{entry.kind === "correction" ? "Corrección de un hecho" : "Eliminación de materiales"}</h3>
            <p>{entry.detail}</p>
            {entry.resolution ? <p><Badge tone="success">Resuelta</Badge> {entry.resolution}</p> :
              <form className="ev-form" aria-label={`Resolver solicitud ${index + 1}`} onSubmit={(event) => {
                const resolution = valueOf(readForm(event), "resolution");
                if (resolution) update({ privacy: item.privacy.map((current, position) => position === index ? { ...current, resolution } : current) },
                  "Guardaste la respuesta de privacidad.");
              }}>
                <TextAreaField label="Respuesta a la persona" name="resolution" required maxLength={800} />
                <ButtonRow><Button type="submit" variant="secondary">Guardar resolución</Button></ButtonRow>
              </form>}
          </div>
        ))}
      </Panel>}
    </div>
  );
}

const roleOptions: { key: Role; label: string }[] = [
  { key: "company", label: "Empresa" },
  { key: "candidate", label: "Profesional" },
  { key: "evaluator", label: "Evaluador" },
];

function CandidateOverview({ item }: { item: EvaluationCase }) {
  return (
    <div className="ev-overview">
      <h2>Tu participación</h2>
      <dl className="ev-details">
        <div><dt>Invitación</dt><dd>{participationLabels[item.participation]}</dd></div>
        <div><dt>Entrevista</dt><dd>{item.completed ? "Completada" : isUnavailable(item) ? "Sin cita vigente" : item.appointment ? "Agendada" : "Por agendar"}</dd></div>
        <div><dt>Cierre</dt><dd>{item.report ? "Puedes revisar hechos de tu experiencia" : isUnavailable(item) ? "Participación terminada" : "Evaluación abierta"}</dd></div>
      </dl>
    </div>
  );
}

function Preview() {
  const [scenario, setScenario] = useState<string | null>("proposal");
  const [item, setItem] = useState<EvaluationCase | null>(() => exampleCase("proposal"));
  const [role, setRole] = useState<Role>("company");
  const [owner, setOwner] = useState(true);
  const [mobile, setMobile] = useState(false);
  const [message, setMessage] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const sequence = useRef(24);

  function moveFocus() {
    requestAnimationFrame(() => title.current?.focus());
  }

  function changeRole(next: Role) {
    if (next === role) return;
    setRole(next);
    setMessage("");
    moveFocus();
  }

  function loadScenario(next: string | null) {
    if (!next) return;
    setScenario(next);
    setItem(exampleCase(next));
    setRole("company");
    setMessage("");
    moveFocus();
  }

  const update: Update = (changes, feedback = "") => {
    setItem((previous) => previous && ({ ...previous, ...changes }));
    setMessage(feedback);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) title.current?.focus();
    });
  };

  function create(input: Parameters<ComponentProps<typeof RequestForm>["create"]>[0]) {
    const sample = exampleCase("proposal")!;
    sequence.current += 1;
    setItem({ ...sample, ...input, id: `EV-${String(sequence.current).padStart(3, "0")}`,
      claimed: false, proposal: null, inviteOpened: input.origin === "profile" });
    setMessage("Enviaste la solicitud a ElFrontend.");
    moveFocus();
  }

  const unopened = item && role === "candidate" && item.origin === "external" && !item.inviteOpened;
  const heading = item ? (role === "candidate" ? unopened ? "Invitación de evaluación" : "Tu evaluación" : `Evaluación de ${item.name}`)
    : role === "company" ? "Nueva evaluación" : "Evaluaciones";
  const candidateStatus = item
    ? item.cancelled ? "Cancelada" : item.report ? "Evaluación cerrada"
      : isUnavailable(item) ? participationLabels[item.participation]
      : item.changeRequested ? "Cambio de cita solicitado" : item.completed ? "Entrevista completada"
      : item.appointment ? "Entrevista agendada" : participationLabels[item.participation]
    : "";
  const subtitle = item ? unopened ? undefined : `${labelFor(vacancies, item.vacancyId)} · ${companyName}`
    : role === "company" ? "Pide a ElFrontend que entreviste a una persona y recomiende cómo avanzar para una vacante." : undefined;
  const showOverview = item && !unopened && (role !== "evaluator" || item.claimed);
  const overview = item && (role === "candidate" ? <CandidateOverview item={item} /> : <Overview item={item} />);

  return (
    <div className="talento-ui ev-preview">
      <header className="ev-preview-tools">
        <div className="ev-preview-mode"><span>Prototipo interactivo</span><small>Datos de ejemplo</small></div>
        <nav aria-label="Vistas por rol" className="ev-role-switch">
          {roleOptions.map(({ key, label }) => (
            <Button key={key} variant="quiet" aria-pressed={role === key} onClick={() => changeRole(key)}>{label}</Button>
          ))}
        </nav>
        <div className="ev-preview-controls">
          <SelectField label="Ejemplo" options={scenarios} value={scenario} onChange={loadScenario} />
          <Button variant="icon" aria-label="Vista móvil" aria-pressed={mobile} onClick={() => setMobile(!mobile)}>
            <Icon name={mobile ? "desktop" : "mobile"} />
          </Button>
        </div>
      </header>
      <div className="ev-frame" data-mobile={mobile}>
        <header className="ev-top">
          <div className="ev-brand"><span aria-hidden="true">E</span><strong>ElFrontend <small>Talento</small></strong></div>
          <div className="ev-top-actions">
            {role === "company" ? (
              <>
                <label className="ev-role-check"><input type="checkbox" checked={!owner} onChange={(event) => setOwner(!event.target.checked)} /> Vista de reclutador</label>
                {item && <Button variant="secondary" onClick={() => loadScenario("new")}>Nueva evaluación</Button>}
              </>
            ) : <span>{role === "candidate" ? "Área profesional" : "Panel de ElFrontend"}</span>}
          </div>
        </header>
        <main>
          <header className="ev-hero">
            <div>
              {item && role !== "candidate" && <span className="ev-case-id">{item.id}</span>}
              <h1 tabIndex={-1} ref={title}>{heading}</h1>
              {subtitle && <p>{subtitle}</p>}
            </div>
            {item && <span className="ev-status" role="status">{role === "candidate" ? candidateStatus : caseStatus(item)}</span>}
          </header>
          <div className={`ev-workspace ${showOverview ? "" : "ev-workspace-single"}`}>
            {showOverview && <>
              <aside className="ev-sidebar" aria-label="Resumen del caso">{overview}</aside>
              <details className="ev-mobile-summary"><summary>{role === "candidate" ? "Tu participación" : "Recorrido del caso"}</summary>{overview}</details>
            </>}
            <div className="ev-main" key={`${role}:${item?.id ?? "new"}`}>
              {message && <Notice tone="success">{message}</Notice>}
              {!item ? (role === "company" ? <RequestForm create={create} /> :
                <div className="ev-content"><Panel title="Aún no hay una evaluación"><p>La empresa puede iniciar una solicitud desde su vista.</p>
                  <ButtonRow><Button variant="secondary" onClick={() => changeRole("company")}>Volver a Empresa</Button></ButtonRow>
                </Panel></div>) : role === "company" ? <CompanyWorkspace item={item} update={update} owner={owner} />
                : role === "candidate" ? <CandidateWorkspace item={item} update={update} /> : <EvaluatorWorkspace item={item} update={update} />}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById("preview");
if (root) createRoot(root).render(<Preview />);
