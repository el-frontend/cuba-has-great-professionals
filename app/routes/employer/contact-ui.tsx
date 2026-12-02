import { Form } from "react-router";
import { Card, Badge, EmptyState, Notice, TextAreaField } from "../../components/ui";
import type { OrganizationMembership } from "../../../workers/modules/companies/organizations";
import type { Vacancy } from "../../../workers/modules/companies/vacancies";
import type { SearchProfile } from "../../../workers/modules/profiles/model";
import type { Message, ThreadSummary } from "../../../workers/modules/contact/threads";
import { ActionLink, EmployerSection, FormSelect, SubmitButton } from "./ui";
import "./contact.css";

function ThreadStatus({ status }: { status: ThreadSummary["status"] }) {
  return <Badge tone={status === "open" ? "success" : "muted"}>{status === "open" ? "Abierta" : "Cerrada"}</Badge>;
}

const time = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function Transcript({ thread, messages }: {
  thread: Pick<ThreadSummary, "organizationName"> & Partial<Pick<ThreadSummary, "professionalName">>;
  messages: readonly Message[];
}) {
  return (
    <ol className="contact-transcript" aria-label="Mensajes">
      {messages.map((item) => (
        <li key={item.id} data-author={item.author}>
          <div className="employer-between">
            <strong>{item.author === "company" ? thread.organizationName : thread.professionalName ?? "Profesional"}</strong>
            <time dateTime={new Date(item.createdAt).toISOString()}>{time.format(item.createdAt)} UTC</time>
          </div>
          <p>{item.body}</p>
        </li>
      ))}
    </ol>
  );
}

export function ContactWorkspace({ organization, threads, selected, toContact, vacancies, path, requestId, message }: {
  organization: OrganizationMembership | null;
  threads: ThreadSummary[];
  selected: { thread: ThreadSummary; messages: Message[] } | null;
  toContact: SearchProfile | null;
  vacancies: Vacancy[];
  path: string;
  requestId: string;
  message?: string;
}) {
  const action = selected ? `${path}/${selected.thread.id}` : toContact ? `${path}?perfil=${toContact.id}` : path;
  const canReply = selected?.thread.status === "open" && selected?.thread.organizationStatus === "verified";
  return (
    <EmployerSection title="Conversaciones" organization={organization ?? undefined}
      intro={selected ? "Historial de la conversación" : "Consulta tus mensajes y responde desde aquí."}
      detail={selected ? organization ? selected.thread.professionalName : selected.thread.organizationName
        : toContact ? `Escribir a ${toContact.displayName}` : undefined}
      parent={toContact ? { label: "Conversaciones", to: path } : undefined}>
      <div className="employer-grid contact-workspace">
        <Card className="employer-panel">
          <h2>Mensajes</h2>
          {threads.length > 0 ? (
            <ul className="employer-list">
              {threads.map((thread) => (
                <li key={thread.id} className="employer-between">
                  <ActionLink variant="quiet" to={`${path}/${thread.id}`} aria-current={selected?.thread.id === thread.id ? "page" : undefined}>
                    {organization ? thread.professionalName : thread.organizationName}
                  </ActionLink>
                  <ThreadStatus status={thread.status} />
                </li>
              ))}
            </ul>
          ) : <EmptyState title="Todavía no hay conversaciones"
            description={organization ? "Abre un perfil de Portafolios para escribirle a su titular." : "Aquí recibirás los mensajes de empresas verificadas."}
            action={organization?.status === "verified" && <ActionLink to={`/organizaciones/${organization.id}/talento`}>Explorar portafolios</ActionLink>} />}
        </Card>
        <div className="employer-stack">
          {message && <Notice tone="error">{message}</Notice>}
          {selected && (
            <Card className="employer-panel">
              <div className="employer-between">
                <h2>{organization ? selected.thread.professionalName : selected.thread.organizationName}</h2>
                <ThreadStatus status={selected.thread.status} />
              </div>
              <Transcript thread={selected.thread} messages={selected.messages} />
              {canReply && (
                <Form method="post" action={action} className="employer-form" aria-label="Responder a la conversación" key={requestId}>
                  <input type="hidden" name="requestId" value={requestId} />
                  <TextAreaField label="Tu respuesta" name="body" maxLength={2000} required />
                  <SubmitButton name="intent" value="reply">Enviar respuesta</SubmitButton>
                </Form>
              )}
              {selected.thread.organizationStatus === "suspended" && <Notice>El acceso de la empresa está suspendido. Puedes consultar el historial.</Notice>}
              {selected.thread.status === "closed" && <Notice>La conversación está cerrada. Puedes consultar el historial.</Notice>}
              {!organization && selected.thread.status === "open" && (
                <Form method="post" action={action} aria-label="Cerrar conversación">
                  <SubmitButton variant="secondary" name="intent" value="close">Cerrar conversación</SubmitButton>
                </Form>
              )}
              {!organization && (
                <details className="contact-report">
                  <summary>Reportar conversación</summary>
                  <Form method="post" action={action} className="employer-form" aria-label="Reportar conversación">
                    <TextAreaField label="Motivo del reporte" name="reason" description="Talento Cubano revisará la conversación. Si sigue abierta, se cerrará al enviar el reporte." maxLength={1000} required />
                    <SubmitButton variant="secondary" name="intent" value="report">Enviar reporte</SubmitButton>
                  </Form>
                </details>
              )}
            </Card>
          )}
          {toContact && (
            <Card className="employer-panel">
              <h2 id="contact-title">Contactar a {toContact.displayName}</h2>
              <p className="employer-meta">{toContact.primaryRole}</p>
              {toContact.contactAllowed ? (
                <Form method="post" action={action} className="employer-form" aria-labelledby="contact-title">
                  <input type="hidden" name="profileId" value={toContact.id} />
                  <input type="hidden" name="requestId" value={requestId} />
                  {vacancies.length > 0 && <FormSelect label="Vacante relacionada" name="vacancyId" initialValue=""
                    options={[{ value: "", label: "Sin vacante asociada" }, ...vacancies.map((item) => ({ value: item.id, label: item.title }))]} />}
                  <TextAreaField label="Mensaje" name="body" maxLength={2000} required
                    description="Incluye el puesto y la modalidad. Podrá responderte aquí." />
                  <SubmitButton name="intent" value="start">Enviar mensaje</SubmitButton>
                </Form>
              ) : <Notice>El profesional tiene el contacto pausado.</Notice>}
            </Card>
          )}
        </div>
      </div>
    </EmployerSection>
  );
}
