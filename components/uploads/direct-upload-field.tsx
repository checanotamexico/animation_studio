"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, UploadCloud, XCircle } from "lucide-react";
import { requestAssetUploadAction } from "@/app/actions/assets";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes } from "@/lib/domain/media";
import type { AssetType } from "@/types/database";

export interface UploadTicketResponse {
  error?: string;
  path?: string;
  signedUrl?: string;
  contentType?: string;
  assetGroupId?: string;
}

export interface UploadedFile {
  path: string;
  filename: string;
  size: number;
  assetGroupId: string;
}

/**
 * Sube un archivo directo del navegador a Storage con una URL firmada
 * (WP-4.1). Muestra progreso y deja en el formulario solo la ruta subida.
 */
export function DirectUploadField({
  id,
  label,
  hint,
  projectId,
  assetType,
  assetGroupId,
  purpose = "asset",
  accept,
  pathName = "uploadPath",
  filenameName = "originalFilename",
  disabled,
  required,
  onUploaded,
  onCleared,
  requestTicket,
}: {
  /** Emisor de URL firmada alternativo (p. ej. master externo). */
  requestTicket?: (file: { filename: string; size: number }) => Promise<UploadTicketResponse>;
  id: string;
  label: string;
  hint?: string;
  projectId: string;
  assetType?: AssetType;
  assetGroupId?: string | null;
  purpose?: "asset" | "consent";
  accept?: string;
  pathName?: string;
  filenameName?: string;
  disabled?: boolean;
  required?: boolean;
  onUploaded?: (file: UploadedFile) => void;
  onCleared?: () => void;
}) {
  const [uploaded, setUploaded] = useState<UploadedFile | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  async function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    xhrRef.current?.abort();
    setUploaded(null);
    setError(null);
    onCleared?.();
    if (!file) {
      setProgress(null);
      return;
    }

    setProgress(0);
    const ticket: UploadTicketResponse = requestTicket
      ? await requestTicket({ filename: file.name, size: file.size })
      : await requestAssetUploadAction({
          projectId,
          type: assetType,
          assetGroupId: assetGroupId ?? null,
          filename: file.name,
          size: file.size,
          purpose,
        });
    if (ticket.error || !ticket.signedUrl || !ticket.path || (!requestTicket && !ticket.assetGroupId)) {
      setProgress(null);
      setError(ticket.error ?? "No se pudo preparar la carga.");
      event.target.value = "";
      return;
    }

    const groupId = ticket.assetGroupId ?? "";
    const path = ticket.path;
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("PUT", ticket.signedUrl);
    xhr.setRequestHeader("content-type", ticket.contentType ?? "application/octet-stream");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      xhrRef.current = null;
      if (xhr.status >= 200 && xhr.status < 300) {
        const result = { path, filename: file.name, size: file.size, assetGroupId: groupId };
        setProgress(100);
        setUploaded(result);
        onUploaded?.(result);
      } else {
        setProgress(null);
        setError(`Storage rechazó el archivo (HTTP ${xhr.status}). Revisa formato y tamaño.`);
      }
    };
    xhr.onerror = () => {
      xhrRef.current = null;
      setProgress(null);
      setError("Se perdió la conexión durante la carga. Vuelve a intentarlo.");
    };
    xhr.send(file);
  }

  const uploading = progress !== null && !uploaded && !error;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="file"
        accept={accept}
        required={required && !uploaded}
        disabled={disabled || uploading}
        onChange={handleChange}
        className="cursor-pointer file:mr-3 file:rounded file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:text-foreground"
      />
      <input type="hidden" name={pathName} value={uploaded?.path ?? ""} />
      <input type="hidden" name={filenameName} value={uploaded?.filename ?? ""} />
      {hint && !uploading && !uploaded && !error && (
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      )}
      {uploading && (
        <div className="space-y-1" aria-live="polite">
          <div className="h-1.5 w-full overflow-hidden rounded bg-secondary">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${progress ?? 0}%` }} />
          </div>
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" /> Subiendo… {progress ?? 0}%
          </p>
        </div>
      )}
      {uploaded && (
        <p className="flex items-center gap-1.5 text-[11px] text-emerald-300" data-testid={`${id}-uploaded`}>
          <CheckCircle2 className="h-3.5 w-3.5" /> {uploaded.filename} · {formatBytes(uploaded.size)} subido
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-[11px] text-red-300">
          <XCircle className="h-3.5 w-3.5" /> {error}
        </p>
      )}
      {!uploaded && !uploading && !error && !hint && (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <UploadCloud className="h-3.5 w-3.5" /> Se sube directo al almacenamiento privado.
        </p>
      )}
    </div>
  );
}

/** Bloque de consentimiento de persona real (WP-4.5) reutilizable. */
export function RealPersonConsentFields({
  idPrefix,
  projectId,
  assetGroupId,
  disabled,
  onUploaded,
}: {
  idPrefix: string;
  projectId: string;
  assetGroupId: string | null;
  disabled?: boolean;
  onUploaded?: (file: UploadedFile) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  return (
    <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
      <label className="flex items-start gap-2.5 text-xs cursor-pointer">
        <input
          type="checkbox"
          name="representsRealPerson"
          value="true"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          disabled={disabled}
          className="mt-0.5 h-4 w-4 rounded border-input accent-amber-500"
        />
        <span className="text-muted-foreground leading-relaxed">
          <strong className="text-foreground">Usa la voz o la imagen de una persona real</strong>{" "}
          (actor, locutor, invitado o clon de voz). Exige su consentimiento firmado; sin él, el
          activo no se puede aprobar.
        </span>
      </label>
      {enabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <DirectUploadField
              id={`${idPrefix}-consent-doc`}
              label="Consentimiento firmado (PDF · máx. 10 MB) *"
              projectId={projectId}
              assetGroupId={assetGroupId}
              purpose="consent"
              accept=".pdf,application/pdf"
              pathName="consentDocumentPath"
              filenameName="consentDocumentFilename"
              disabled={disabled}
              required
              onUploaded={onUploaded}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-consent-scope`}>Alcance autorizado *</Label>
            <Input
              id={`${idPrefix}-consent-scope`}
              name="consentScope"
              placeholder="Ej. Voz para episodios 1–10, web y redes"
              required
              disabled={disabled}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-consent-until`}>Vigencia (opcional)</Label>
            <Input
              id={`${idPrefix}-consent-until`}
              name="consentValidUntil"
              type="date"
              disabled={disabled}
            />
          </div>
        </div>
      )}
    </div>
  );
}
