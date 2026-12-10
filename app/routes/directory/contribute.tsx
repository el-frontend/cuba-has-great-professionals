import { PageTrail } from "../../components/editorial/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { data, Link, redirect } from "react-router";
import { isTrustedAuthOrigin } from "../../../workers/auth/auth";
import { submitAnonymousContribution } from "../../../workers/modules/directory/contributions";
import { DirectoryError } from "../../../workers/modules/directory/directory";
import { Button, Card, SelectField } from "../../components/ui";
import { PageSeo } from "../../seo";
import { cloudflareContext } from "../../worker-context.server";
import { readUrlEncodedForm } from "../../form-data.server";
import type { Route } from "./+types/contribute";
import { directoryFormHeaders, modalityLabels } from "./shared";
import "./directory.css";

export const handle = { indexable: true };

const draftKey = "talento:directory-contribution";
const genericError = "No pudimos enviar tu aporte. Vuelve a intentarlo.";
const fields = ["submissionId", "companyName", "kind", "sourceUrl", "explanation"] as const;
type Draft = Record<(typeof fields)[number], string>;
const emptyDraft = (submissionId: string): Draft => ({
  submissionId, companyName: "", kind: "remote_cuba", sourceUrl: "", explanation: "",
});

function formDraft(form: FormData): Draft {
  return {
    submissionId: String(form.get("submissionId") ?? "").slice(0, 36),
    companyName: String(form.get("companyName") ?? "").slice(0, 120),
    kind: String(form.get("kind") ?? "").slice(0, 20),
    sourceUrl: String(form.get("sourceUrl") ?? "").slice(0, 2048),
    explanation: String(form.get("explanation") ?? "").slice(0, 1500),
  };
}

export const headers = () => directoryFormHeaders;

export function loader({ request }: Route.LoaderArgs) {
  return { submissionId: crypto.randomUUID(), received: new URL(request.url).searchParams.has("recibido") };
}

export async function action({ context, request }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const failure = (message: string, status: number, draft?: Draft, conflict = false) =>
    data({ message, draft, conflict }, { status, headers: directoryFormHeaders });
  if (!isTrustedAuthOrigin(env, request)) return failure("Envía el aporte desde Talento Cubano.", 403);
  const form = await readUrlEncodedForm(request);
  if (!form) return failure("Revisa los datos e inténtalo de nuevo.", 400);
  const draft = formDraft(form);
  if (form.get("intent") === "fresh") {
    return data({ message: "", draft: { ...draft, submissionId: crypto.randomUUID() }, conflict: false }, { headers: directoryFormHeaders });
  }
  const payload = Object.fromEntries(form);
  try {
    await submitAnonymousContribution(env, payload, request.headers);
    return redirect("/aportar?recibido=1", { status: 303, headers: directoryFormHeaders });
  } catch (error) {
    if (error instanceof DirectoryError) return failure(error.message, error.status, draft, error.code === "submission_conflict");
    return failure(genericError, 503, draft);
  }
}

export default function DirectoryContribution({ loaderData, actionData }: Route.ComponentProps) {
  const [draft, setDraft] = useState(() => actionData?.draft ?? emptyDraft(loaderData.submissionId));
  const [message, setMessage] = useState(actionData?.message ?? "");
  const [conflict, setConflict] = useState(actionData?.conflict ?? false);
  const [pending, setPending] = useState(false);
  const [received, setReceived] = useState(loaderData.received);
  const alert = useRef<HTMLParagraphElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    try {
      if (loaderData.received) {
        sessionStorage.removeItem(draftKey);
        return;
      }
      const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
      if (!actionData?.draft && saved && fields.every((key) => typeof saved[key] === "string")) setDraft(saved);
    } catch {
      // El formulario sigue disponible si el navegador bloquea el almacenamiento.
    }
  }, [loaderData.received, actionData]);

  useEffect(() => {
    if (message) alert.current?.focus();
    if (received) status.current?.focus();
  }, [message, received]);

  function persist(next: Draft) {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      // El formulario conserva los campos mientras siga abierto.
    }
  }

  function change(field: keyof Draft, value: string) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    persist(next);
    if (!conflict) setMessage("");
  }

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const submitter = event.nativeEvent.submitter;
    if (submitter instanceof HTMLButtonElement && submitter.value === "fresh") {
      change("submissionId", crypto.randomUUID());
      setConflict(false);
      setMessage("");
      return;
    }
    const form = new FormData(event.currentTarget);
    persist(formDraft(form));
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/directory/contributions", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)),
      });
      if (!response.ok) {
        const failure = await response.json<{ error?: { message?: string; code?: string } }>().catch(() => null);
        setConflict(failure?.error?.code === "submission_conflict");
        setMessage(failure?.error?.message ?? genericError);
        return;
      }
      try { sessionStorage.removeItem(draftKey); } catch { /* Almacenamiento bloqueado. */ }
      setConflict(false);
      setReceived(true);
    } catch {
      setMessage(genericError);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="shell directory directory-contribution">
      <PageSeo path="/aportar" title="Aportar una referencia | Talento Cubano"
        description="Comparte una referencia de una empresa que contrata en remoto desde Cuba o patrocina visas. El equipo de Talento Cubano revisará tu aporte."
        noindex={loaderData.received} />
      <PageTrail title="Aportar una referencia" />
      <header className="directory-heading">
        <div>
          <h1>Aportar una referencia</h1>
          <p>Comparte una referencia de contratación para que Talento Cubano la revise.</p>
        </div>
      </header>
      {received ? (
        <Card as="div" className="directory-card">
          <p className="directory-notice" role="status" tabIndex={-1} ref={status}>Recibimos tu aporte. Está pendiente de revisión.</p>
          <a className="directory-button directory-secondary" href="/aportar">Enviar otro aporte</a>
        </Card>
      ) : (
        <form className="directory-form directory-card" action="/aportar" method="post" onSubmit={send} aria-label="Aportar una referencia">
          {message && <p className="directory-alert" role="alert" tabIndex={-1} ref={alert}>{message}</p>}
          <input type="hidden" name="submissionId" value={draft.submissionId} />
          <label>Empresa
            <input name="companyName" required maxLength={120} autoComplete="organization" value={draft.companyName}
              onChange={(event) => change("companyName", event.target.value)} />
          </label>
          <SelectField label="Modalidad" name="kind" value={draft.kind} required
            onChange={(value) => change("kind", value ?? "")}
            options={Object.entries(modalityLabels).map(([value, label]) => ({ value, label }))} />
          <fieldset className="directory-form">
            <legend>Referencia o explicación</legend>
            <p id="aportar-fuente">Completa al menos uno de estos campos.</p>
            <label>Enlace de referencia
              <input name="sourceUrl" type="url" maxLength={2048} value={draft.sourceUrl} aria-describedby="aportar-fuente"
                autoCapitalize="none" spellCheck={false} onChange={(event) => change("sourceUrl", event.target.value)} />
            </label>
            <label>Explicación
              <textarea name="explanation" rows={4} maxLength={1500} value={draft.explanation} aria-describedby="aportar-fuente"
                onChange={(event) => change("explanation", event.target.value)} />
            </label>
          </fieldset>
          <label>Correo de seguimiento (opcional)
            <input name="followUpEmail" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} />
          </label>
          <div className="directory-actions">
            <Button type="submit" disabled={pending}>{pending ? "Enviando…" : "Enviar aporte"}</Button>
            {conflict && (
              <Button variant="secondary" type="submit" name="intent" value="fresh" formNoValidate>
                Preparar un aporte nuevo
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
