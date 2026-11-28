import { Button } from "../../components/ui/button";
import { useEnhancedControls } from "../../components/ui/fields";
import { useRef, useState } from "react";
import type { CvMetadata } from "../../../workers/modules/profiles/cv";

type CvAction = "upload" | "remove" | "share" | "unshare";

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
  const enhanced = useEnhancedControls();
  const [cv, setCv] = useState(initial),
    [current, setCurrent] = useState(version);
  const [file, setFile] = useState<File | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const uploadId = useRef(""),
    input = useRef<HTMLInputElement>(null);
  const disabled = !enhanced || busy || !profileId;

  async function send(action: CvAction) {
    if (!profileId || disabled || (action === "upload" ? !file : !cv)) return;
    const sharing = action === "share" || action === "unshare";
    setBusy(true);
    try {
      const headers: Record<string, string> = {
        "X-Expected-Version": String(current),
        "X-Profile-Account": scope,
        "X-Expected-Profile-Id": profileId,
      };
      if (file && action === "upload") {
        if (file.size > 5 * 1024 * 1024) {
          setMessage("El archivo supera el máximo de 5 MiB.");
          return;
        }
        headers["X-Upload-Id"] = uploadId.current;
        headers["X-File-Name"] = encodeURIComponent(file.name);
        headers["Content-Type"] = "application/pdf";
      }
      if (sharing) headers["Content-Type"] = "application/json";
      const response = await fetch("/api/me/profile/cv", {
        method: sharing ? "PATCH" : action === "remove" ? "DELETE" : "PUT",
        headers,
        body: sharing ? JSON.stringify({ sharedWithCompanies: action === "share" }) : action === "upload" ? file : null,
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
      const next: CvMetadata | null = action === "remove" ? null : await response.json();
      setCurrent(next?.version ?? current + 1);
      setCv(next);
      if (!sharing) {
        setFile(null);
        if (input.current) input.current.value = "";
      }
      const confirmation: Record<CvAction, string> = {
        upload: "CV guardado.",
        remove: "El CV se retiró.",
        share: "El CV está compartido con empresas verificadas.",
        unshare: "El CV volvió a ser privado.",
      };
      setMessage(confirmation[action]);
    } catch {
      setMessage(sharing ? "No pudimos confirmar el permiso. Puedes reintentar."
        : "No pudimos confirmar la carga. Puedes reintentar el CV.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="profile-section" aria-labelledby="cv-title">
      <h2 id="cv-title">Currículum</h2>
      <p>Sube un PDF de hasta 5 MiB. Cada archivo nuevo es privado hasta que elijas compartirlo.</p>
      {cv && (
        <p>
          <a href="/api/me/profile/cv" download>
            {cv.fileName}
          </a>{" "}
          · {cv.sharedWithCompanies ? "Compartido con empresas verificadas" : "Privado"}
        </p>
      )}
      {cv && <p>Las empresas verificadas solo pueden descargarlo mientras tu perfil esté visible.</p>}
      {!profileId && <p>Guarda el perfil por primera vez para adjuntar tu CV.</p>}
      <label>
        Archivo PDF
        <input
          ref={input}
          disabled={disabled}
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
        <Button type="button" disabled={disabled || !file} onClick={() => send("upload")}>
          {busy ? "Actualizando…" : "Guardar CV"}
        </Button>
        {cv && <>
          <Button variant="secondary" disabled={disabled} onClick={() => send(cv.sharedWithCompanies ? "unshare" : "share")}>
            {cv.sharedWithCompanies ? "Dejar de compartir CV" : "Compartir CV con empresas verificadas"}
          </Button>
          <Button variant="secondary" disabled={disabled} onClick={() => send("remove")}>Retirar CV</Button>
        </>}
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
