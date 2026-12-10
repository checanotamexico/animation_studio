"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  approveAssetVersionAction,
  requestAssetChangesAction,
  submitAssetForReviewAction,
  updateAssetDraftLicenseAction,
  uploadAssetVersionAction,
  type AssetActionState,
} from "@/app/actions/assets";
import { MediaPreview } from "@/components/assets/media-preview";
import { RequestChangesButton } from "@/components/review/request-changes-button";
import {
  DirectUploadField,
  RealPersonConsentFields,
} from "@/components/uploads/direct-upload-field";
import { acceptForAssetType, describeAllowedFiles } from "@/lib/domain/media";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  consentProblem,
  LICENSE_ORIGIN_LABELS,
  parseLicenseInfo,
  type LicenseOrigin,
} from "@/lib/domain/metadata";
import type { AssetStatus, Tables } from "@/types/database";

export interface AssetVersionView {
  asset: Tables<"assets">;
  signedUrl: string | null;
  linkedScenes: Array<{
    sceneId: string;
    sceneOrder: number;
    episodeId: string;
    episodeNumber: number;
    episodeTitle: string;
  }>;
}

const INITIAL_UPLOAD_STATE: AssetActionState = {};

function statusVariant(status: AssetStatus) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "IN_REVIEW":
      return "warning" as const;
    case "OBSOLETE":
      return "outline" as const;
    default:
      return "secondary" as const;
  }
}

export function AssetDetailClient({
  projectId,
  assetGroupId,
  characterName,
  versions,
  canEdit,
  canApprove,
  canRequestChanges,
}: {
  projectId: string;
  assetGroupId: string;
  characterName: string | null;
  versions: AssetVersionView[];
  canEdit: boolean;
  canApprove: boolean;
  canRequestChanges: boolean;
}) {
  const router = useRouter();
  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    versions[0]?.asset.id ?? "",
  );
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);

  // Upload v+1 modal state
  const [newVerOpen, setNewVerOpen] = useState(false);
  const [uploadState, uploadFormAction, isUploading] = useActionState(
    uploadAssetVersionAction,
    INITIAL_UPLOAD_STATE,
  );
  const uploadFormRef = useRef<HTMLFormElement>(null);

  const selectedView =
    versions.find((v) => v.asset.id === selectedAssetId) ?? versions[0];
  const selectedAsset = selectedView.asset;
  const maxVersion = versions.reduce(
    (max, v) => Math.max(max, v.asset.version_number),
    0,
  );
  const latestLicense = parseLicenseInfo(versions[0]?.asset.license_info);
  const selectedLicense = parseLicenseInfo(selectedAsset.license_info);
  const selectedConsentProblem = consentProblem(selectedAsset.license_info);

  const [newVerOrigin, setNewVerOrigin] = useState<LicenseOrigin>(
    (latestLicense.origin as LicenseOrigin) || "ORIGINAL_STUDIO",
  );

  // Edit draft license modal state
  const [editMetaOpen, setEditMetaOpen] = useState(false);
  const [editOrigin, setEditOrigin] = useState<string>(
    selectedLicense.origin || "ORIGINAL_STUDIO",
  );
  const [editLicenseType, setEditLicenseType] = useState<string>(
    selectedLicense.license_type,
  );
  const [editAttribution, setEditAttribution] = useState<string>(
    selectedLicense.source_attribution,
  );
  const [editConsentNotes, setEditConsentNotes] = useState<string>(
    selectedLicense.consent_notes ?? "",
  );

  useEffect(() => {
    if (uploadState.success) {
      uploadFormRef.current?.reset();
      setNewVerOpen(false);
      if (uploadState.assetId) {
        setSelectedAssetId(uploadState.assetId);
      }
      setFeedback({
        type: "success",
        message: `Nueva versión v${maxVersion + 1} subida en estado DRAFT.`,
      });
      router.refresh();
    }
  }, [uploadState.success, uploadState.assetId, maxVersion, router]);

  function handleSelectVersion(assetId: string) {
    setSelectedAssetId(assetId);
    setFeedback(null);
    const target = versions.find((v) => v.asset.id === assetId);
    if (target) {
      const lic = parseLicenseInfo(target.asset.license_info);
      setEditOrigin(lic.origin || "ORIGINAL_STUDIO");
      setEditLicenseType(lic.license_type);
      setEditAttribution(lic.source_attribution);
      setEditConsentNotes(lic.consent_notes ?? "");
    }
  }

  function handleSubmitReview() {
    setFeedback(null);
    startTransition(async () => {
      const res = await submitAssetForReviewAction({
        projectId,
        assetGroupId,
        assetId: selectedAsset.id,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Versión v${selectedAsset.version_number} enviada a revisión (IN_REVIEW).`,
        });
        router.refresh();
      }
    });
  }

  function handleApprove() {
    setFeedback(null);
    startTransition(async () => {
      const res = await approveAssetVersionAction({
        projectId,
        assetGroupId,
        assetId: selectedAsset.id,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setFeedback({
          type: "success",
          message: `Versión v${selectedAsset.version_number} APROBADA y bloqueada de forma inmutable (FR-011).`,
        });
        router.refresh();
      }
    });
  }

  function handleSaveDraftLicense() {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateAssetDraftLicenseAction({
        projectId,
        assetGroupId,
        assetId: selectedAsset.id,
        origin: editOrigin,
        licenseType: editLicenseType,
        sourceAttribution: editAttribution,
        consentNotes: editConsentNotes,
      });
      if (res.error) {
        setFeedback({ type: "error", message: res.error });
      } else {
        setEditMetaOpen(false);
        setFeedback({
          type: "success",
          message: `Metadatos de licencia de v${selectedAsset.version_number} actualizados.`,
        });
        router.refresh();
      }
    });
  }

  const isLocked = selectedAsset.status === "APPROVED";

  return (
    <div className="space-y-6">
      {/* Action Header Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 lg:flex-row lg:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs">
              {ASSET_TYPE_LABELS[selectedAsset.type]}
            </Badge>
            <Badge variant="default" className="font-mono text-xs">
              v{selectedAsset.version_number}
            </Badge>
            <Badge
              variant={statusVariant(selectedAsset.status)}
              className="font-mono text-xs"
            >
              {selectedAsset.status} · {ASSET_STATUS_LABELS[selectedAsset.status]}
            </Badge>
            {isLocked && (
              <Badge variant="success" className="font-mono text-[10px]">
                <Lock className="mr-1 h-3 w-3" />
                Inmutable FR-011
              </Badge>
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            {selectedAsset.name}
          </h1>
          {characterName && (
            <p className="text-xs text-muted-foreground">
              Personaje asociado:{" "}
              <span className="font-medium text-foreground">{characterName}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Upload v+1 Modal */}
          <Dialog open={newVerOpen} onOpenChange={setNewVerOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" disabled={!canEdit}>
                <Upload className="h-4 w-4" />
                Subir nueva versión (v{maxVersion + 1})
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  Subir Versión v{maxVersion + 1} de {selectedAsset.name}
                </DialogTitle>
                <DialogDescription>
                  Las versiones anteriores (incluidas las{" "}
                  <code className="font-mono">APPROVED</code>) permanecen
                  intactas. Esta nueva versión nacerá en estado{" "}
                  <code className="font-mono">DRAFT</code>.
                </DialogDescription>
              </DialogHeader>

              {uploadState.error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200"
                >
                  {uploadState.error}
                </div>
              )}

              <form
                ref={uploadFormRef}
                action={uploadFormAction}
                className="space-y-4"
              >
                <input type="hidden" name="projectId" value={projectId} />
                <input type="hidden" name="assetGroupId" value={assetGroupId} />
                <input type="hidden" name="origin" value={newVerOrigin} />

                <DirectUploadField
                  id="newver-file"
                  label={`Archivo v${maxVersion + 1} *`}
                  hint={describeAllowedFiles(selectedAsset.type)}
                  projectId={projectId}
                  assetType={selectedAsset.type}
                  assetGroupId={assetGroupId}
                  accept={acceptForAssetType(selectedAsset.type)}
                  required
                  disabled={isUploading}
                />

                <div className="space-y-3 rounded-lg border border-border bg-background/50 p-3.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    Procedencia y Licencia (FR-013)
                  </p>
                  <div className="space-y-1.5">
                    <Label>Origen *</Label>
                    <Select
                      value={newVerOrigin}
                      onValueChange={(v) => setNewVerOrigin(v as LicenseOrigin)}
                      disabled={isUploading}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(LICENSE_ORIGIN_LABELS).map(
                          ([key, label]) => (
                            <SelectItem key={key} value={key}>
                              {label}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="newver-lic">Tipo de licencia *</Label>
                    <Input
                      id="newver-lic"
                      name="licenseType"
                      defaultValue={latestLicense.license_type}
                      required
                      disabled={isUploading}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="newver-attr">Autor / Fuente *</Label>
                    <Input
                      id="newver-attr"
                      name="sourceAttribution"
                      defaultValue={latestLicense.source_attribution}
                      required
                      disabled={isUploading}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="newver-notes">Notas de derechos</Label>
                    <Input
                      id="newver-notes"
                      name="consentNotes"
                      defaultValue={latestLicense.consent_notes ?? ""}
                      disabled={isUploading}
                    />
                  </div>

                  <RealPersonConsentFields
                    idPrefix="newver"
                    projectId={projectId}
                    assetGroupId={assetGroupId}
                    disabled={isUploading}
                  />

                  <label className="flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      name="consentConfirmed"
                      value="true"
                      required
                      disabled={isUploading}
                      className="mt-0.5 h-4 w-4 accent-indigo-500"
                    />
                    <span className="text-muted-foreground">
                      Confirmo consentimiento y derechos de uso comercial para
                      esta nueva versión.
                    </span>
                  </label>
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setNewVerOpen(false)}
                    disabled={isUploading}
                  >
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={isUploading}>
                    {isUploading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Subiendo v{maxVersion + 1}...
                      </>
                    ) : (
                      `Subir v${maxVersion + 1} (DRAFT)`
                    )}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          {selectedAsset.status === "DRAFT" && (
            <Button
              type="button"
              variant="secondary"
              onClick={handleSubmitReview}
              disabled={!canEdit || isPending}
            >
              <Send className="h-3.5 w-3.5" />
              Enviar a revisión
            </Button>
          )}

          {selectedAsset.status === "IN_REVIEW" && (
            <RequestChangesButton
              itemLabel={`v${selectedAsset.version_number}`}
              disabled={!canRequestChanges || isPending}
              disabledReason="Solo Producción, Dirección o QA piden cambios"
              onSubmit={(comments) =>
                requestAssetChangesAction({
                  projectId,
                  assetGroupId,
                  assetId: selectedAsset.id,
                  comments,
                })
              }
              onDone={() => {
                setFeedback({
                  type: "success",
                  message: `Cambios solicitados: v${selectedAsset.version_number} vuelve a DRAFT.`,
                });
                router.refresh();
              }}
            />
          )}

          {selectedAsset.status === "IN_REVIEW" && (
            <Button
              type="button"
              className="bg-emerald-600 hover:bg-emerald-500 text-white"
              onClick={handleApprove}
              disabled={!canApprove || isPending || Boolean(selectedConsentProblem)}
              title={
                !canApprove
                  ? "Solo CREATIVE_DIRECTOR o PRODUCER_ADMIN pueden aprobar activos"
                  : selectedConsentProblem
                    ? `No se puede aprobar: ${selectedConsentProblem}. Edita la licencia de esta versión.`
                    : undefined
              }
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Aprobar Activo v{selectedAsset.version_number}
            </Button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`rounded-lg border p-3.5 text-sm ${
            feedback.type === "error"
              ? "border-red-500/40 bg-red-500/10 text-red-200"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {isLocked && (
        <div className="flex items-start gap-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">
              Versión v{selectedAsset.version_number} bloqueada tras aprobación
              (FR-011)
            </p>
            <p className="mt-0.5 text-xs text-emerald-200/85">
              Tanto los triggers de PostgreSQL como las Server Actions impiden
              modificar <code className="font-mono">uri</code>,{" "}
              <code className="font-mono">version_number</code> o{" "}
              <code className="font-mono">license_info</code> de este registro.
              Para iterar, sube una nueva versión{" "}
              <code className="font-mono">v{maxVersion + 1}</code> en estado{" "}
              <code className="font-mono">DRAFT</code>.
            </p>
          </div>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Preview & Metadata */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                Vista Previa · Versión v{selectedAsset.version_number}
              </CardTitle>
              <CardDescription className="font-mono text-xs">
                {selectedAsset.format ?? "archivo"} · {selectedAsset.uri}
              </CardDescription>
            </div>
            {selectedView.signedUrl && (
              <Button asChild variant="outline" size="sm">
                <a
                  href={selectedView.signedUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir
                </a>
              </Button>
            )}
          </CardHeader>

          <CardContent className="space-y-5">
            {/* Media Renderer */}
            <div className="flex min-h-72 items-center justify-center overflow-hidden rounded-lg border border-border bg-background/80 p-4">
              <MediaPreview
                url={selectedView.signedUrl}
                format={selectedAsset.format}
                uri={selectedAsset.uri}
                name={`${selectedAsset.name} v${selectedAsset.version_number}`}
              />
            </div>

            {/* License & Provenance Card */}
            <div className="rounded-lg border border-border bg-background/50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                  Procedencia y Licencia (FR-013)
                </p>

                {!isLocked && canEdit ? (
                  <Dialog open={editMetaOpen} onOpenChange={setEditMetaOpen}>
                    <DialogTrigger asChild>
                      <Button variant="outline" size="sm">
                        Editar licencia (borrador)
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>
                          Editar licencia de v{selectedAsset.version_number}
                        </DialogTitle>
                        <DialogDescription>
                          Solo permitido mientras la versión no esté en estado{" "}
                          <code className="font-mono">APPROVED</code>.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <Label>Origen</Label>
                          <Select
                            value={editOrigin}
                            onValueChange={setEditOrigin}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(LICENSE_ORIGIN_LABELS).map(
                                ([key, label]) => (
                                  <SelectItem key={key} value={key}>
                                    {label}
                                  </SelectItem>
                                ),
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label>Tipo de licencia</Label>
                          <Input
                            value={editLicenseType}
                            onChange={(e) => setEditLicenseType(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Autor / Fuente</Label>
                          <Input
                            value={editAttribution}
                            onChange={(e) => setEditAttribution(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Notas</Label>
                          <Input
                            value={editConsentNotes}
                            onChange={(e) => setEditConsentNotes(e.target.value)}
                          />
                        </div>
                      </div>
                      <DialogFooter>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setEditMetaOpen(false)}
                        >
                          Cancelar
                        </Button>
                        <Button
                          type="button"
                          onClick={handleSaveDraftLicense}
                          disabled={isPending}
                        >
                          Guardar
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                ) : isLocked ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300">
                    <Lock className="h-3 w-3" />
                    Bloqueado
                  </span>
                ) : null}
              </div>

              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">Origen: </span>
                  <span className="text-foreground">
                    {LICENSE_ORIGIN_LABELS[
                      selectedLicense.origin as LicenseOrigin
                    ] ??
                      (selectedLicense.origin || "—")}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Licencia: </span>
                  <span className="text-foreground">
                    {selectedLicense.license_type || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">
                    Autor / Fuente:{" "}
                  </span>
                  <span className="text-foreground">
                    {selectedLicense.source_attribution || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Consentimiento: </span>
                  <span className={selectedConsentProblem ? "text-red-300" : "text-emerald-300"}>
                    {selectedConsentProblem
                      ? `Pendiente: ${selectedConsentProblem}`
                      : "Confirmado ✓"}
                  </span>
                </div>
                {selectedLicense.represents_real_person && (
                  <div className="sm:col-span-2 rounded border border-amber-500/30 bg-amber-500/5 p-2">
                    <span className="text-amber-200">Voz o imagen de persona real · </span>
                    <span className="text-foreground">
                      Alcance: {selectedLicense.consent_scope || "—"} · Vigencia:{" "}
                      {selectedLicense.consent_valid_until || "sin vencimiento"} · Documento:{" "}
                      {selectedLicense.consent_document_uri ? "adjunto" : "falta"}
                    </span>
                  </div>
                )}
                {selectedLicense.consent_notes && (
                  <div className="sm:col-span-2">
                    <span className="text-muted-foreground">Notas: </span>
                    <span className="text-foreground">
                      {selectedLicense.consent_notes}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Scenes using this exact version */}
            <div className="rounded-lg border border-border bg-background/50 p-4 space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                <Link2 className="h-4 w-4" />
                Escenas que fijan exactamente v{selectedAsset.version_number} (
                {selectedView.linkedScenes.length})
              </p>

              {selectedView.linkedScenes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Ninguna escena ha vinculado todavía esta versión.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {selectedView.linkedScenes.map((link) => (
                    <Link
                      key={link.sceneId}
                      href={`/dashboard/projects/${projectId}/episodes/${link.episodeId}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs hover:border-primary/50"
                    >
                      <Badge variant="outline" className="font-mono text-[10px]">
                        EP #{link.episodeNumber}
                      </Badge>
                      <span>Escena #{link.sceneOrder}</span>
                      <span className="text-muted-foreground">
                        · {link.episodeTitle}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Version History Sidebar */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4 text-indigo-400" />
              Historial de Versiones ({versions.length})
            </CardTitle>
            <CardDescription>
              Cada versión conserva su archivo en Storage y su estado de
              aprobación de forma independiente.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {versions.map((v) => {
              const isSelected = v.asset.id === selectedAsset.id;
              return (
                <button
                  key={v.asset.id}
                  type="button"
                  onClick={() => handleSelectVersion(v.asset.id)}
                  className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "border-primary/60 bg-primary/10"
                      : "border-border bg-background/50 hover:bg-accent/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold">
                      v{v.asset.version_number}
                      {v.asset.status === "APPROVED" && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                    </span>
                    <Badge
                      variant={statusVariant(v.asset.status)}
                      className="font-mono text-[10px]"
                    >
                      {v.asset.status}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                    {v.asset.format ?? "archivo"} ·{" "}
                    {v.linkedScenes.length}{" "}
                    {v.linkedScenes.length === 1 ? "escena" : "escenas"}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                    {new Date(v.asset.created_at).toLocaleString("es-MX", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </p>
                </button>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
