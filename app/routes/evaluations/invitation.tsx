import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Button, Icon, Notice, TextField } from "../../components/ui";
import type { Route } from "./+types/invitation";
import { ActionLink } from "../employer/ui";
import { candidateApi, candidateRequest } from "./candidate-client";
import { candidateHeaders, view } from "./shared.server";
import { Actions, ErrorNotice, EvaluationFrame, Panel } from "./ui";

export const headers = () => candidateHeaders;
export function loader({ params }: Route.LoaderArgs) { return view({ caseId: params.caseId }, candidateHeaders); }

export function RecoverEvaluation({ caseId }: { caseId: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await candidateRequest(`${candidateApi(caseId)}/reacceso`, { email: input.get("email") });
      setResult("Si ese correo tiene acceso a la evaluación, recibirás un enlace para volver al caso.");
    } catch {
      setError("No pudimos procesar la solicitud. Inténtalo de nuevo.");
    } finally { setBusy(false); }
  }
  return <Panel title="Solicitar un enlace de acceso">
    <p>Usa el correo en el que recibiste la invitación. Si venció, Talento Cubano puede enviarte una invitación nueva.</p>
    {result ? <Notice tone="success">{result}</Notice> :
      <form className="ev-form" aria-label="Solicitar enlace de acceso" onSubmit={recover}>
        <TextField label="Correo de la invitación" name="email" type="email" autoComplete="email" maxLength={254} required />
        <ErrorNotice message={error} />
        <Actions><Button type="submit" disabled={busy}>Solicitar enlace de acceso</Button></Actions>
      </form>}
  </Panel>;
}

export default function Invitation({ loaderData }: Route.ComponentProps) {
  const { caseId } = loaderData;
  const token = useRef<string | null>(null);
  const [canConfirm, setCanConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const destination = `/evaluaciones/${encodeURIComponent(caseId)}`;

  useEffect(() => {
    const value = new URLSearchParams(location.hash.slice(1)).get("token");
    token.current = value && value.length <= 128 ? value : null;
    setCanConfirm(!!token.current);
  }, [caseId]);

  async function confirm() {
    if (!token.current || pending) return;
    setPending(true);
    setError("");
    // Keep the credential in memory while the explicit exchange is pending.
    history.replaceState(history.state, "", location.pathname + location.search);
    try {
      await candidateRequest(`${candidateApi(caseId)}/verificar`, { token: token.current });
      token.current = null;
      location.replace(destination);
    } catch {
      setError("El enlace no se pudo confirmar. Si ya lo usaste o venció, solicita otro acceso.");
    } finally { setPending(false); }
  }

  return <EvaluationFrame title="Invitación de evaluación" single>
    <Panel title="Abre tu evaluación">
      <p>Confirma el acceso para consultar la vacante y decidir si quieres participar.</p>
      <ErrorNotice message={error} />
      <Actions>
        {canConfirm && <Button onClick={() => void confirm()} disabled={pending}>Confirmar acceso <Icon name="arrow" /></Button>}
        <ActionLink to={destination}>Volver a mi evaluación</ActionLink>
      </Actions>
    </Panel>
    <RecoverEvaluation caseId={caseId} />
  </EvaluationFrame>;
}
