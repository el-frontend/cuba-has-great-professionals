import { Button } from "../../components/ui/button";
import { useRef, useState } from "react";
import type { CvMetadata } from "../../../workers/modules/profiles/cv";
export function CvEditor({
  initial,
  version,
  scope,
  profileId,
}: {
  initial: CvMetadata | null;
  version: number;
  scope: string;
  profileId: string | null;
}) {
  const [cv, setCv] = useState(initial),
    [current, setCurrent] = useState(version);
  const [file, setFile] = useState<File | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const uploadId = useRef(""),
    input = useRef<HTMLInputElement>(null);
  async function send(remove = false) {
    if (!profileId || busy || (!remove && !file)) return;
    setBusy(true);
    try {
      const headers: Record<string, string> = {
        "X-Expected-Version": String(current),
        "X-Profile-Account": scope,
        "X-Expected-Profile-Id": profileId,
      };
      if (file && !remove) {
        if (file.size > 5 * 1024 * 1024) {
          setMessage("El archivo supera el máximo de 5 MiB.");
          return;
        }
        headers["X-Upload-Id"] = uploadId.current;
        headers["X-File-Name"] = encodeURIComponent(file.name);
        headers["Content-Type"] = "application/pdf";
      }
      const response = await fetch("/api/me/profile/cv", {
        method: remove ? "DELETE" : "PUT",
        headers,
        body: remove ? null : file,
      });
      if (!response.ok) {
        if (response.status === 409) {
          const latest = await fetch("/api/me/profile", { headers: { "X-Profile-Account": scope } });
          if (latest.ok) {
            const state = await latest.json<{
              profile: { id: string } | null;
              cvVersion: number;
              cv: CvMetadata | null;
            }>();
            if (state.profile?.id !== profileId) {
              setFile(null);
              setCv(null);
              if (input.current) input.current.value = "";
              setMessage("El perfil cambió. Abre el perfil actual antes de cargar otro archivo.");
              return;
            }
            setCurrent(state.cvVersion);
            setCv(state.cv);
            uploadId.current = crypto.randomUUID();
          }
        }
        setMessage(
          (await response.json<{ error: { message: string } }>()).error?.message ??
            "No pudimos guardar el CV. Puedes reintentar.",
        );
        return;
      }
      const next: CvMetadata | null = remove ? null : await response.json();
      setCurrent(next?.version ?? current + 1);
      setCv(next);
      setFile(null);
      if (input.current) input.current.value = "";
      setMessage(remove ? "El CV se retiró." : "CV guardado.");
    } catch {
      setMessage("No pudimos confirmar la carga. Puedes reintentar el CV.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="profile-section" aria-labelledby="cv-title">
      <h2 id="cv-title">CV privado</h2>
      <p>Sube un PDF de hasta 5 MiB. Solo tú puedes descargarlo.</p>
      {cv && (
        <p>
          <a href="/api/me/profile/cv" download>
            {cv.fileName}
          </a>{" "}
          · Versión {cv.version}
        </p>
      )}
      {!profileId && <p>Guarda el perfil por primera vez para adjuntar tu CV.</p>}
      <label>
        Archivo PDF
        <input
          ref={input}
          disabled={!profileId || busy}
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            uploadId.current = crypto.randomUUID();
            setMessage("");
          }}
        />
      </label>
      <div className="profile-actions">
        <Button type="button" disabled={!file || busy || !profileId} onClick={() => send()}>
          {busy ? "Actualizando…" : "Guardar CV"}
        </Button>
        {cv && (
          <Button variant="secondary" disabled={busy} onClick={() => send(true)}>
            Retirar CV
          </Button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
