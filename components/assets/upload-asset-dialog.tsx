"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck, Upload } from "lucide-react";
import {
  uploadAssetAction,
  type AssetActionState,
} from "@/app/actions/assets";
import { Button } from "@/components/ui/button";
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
  DirectUploadField,
  RealPersonConsentFields,
} from "@/components/uploads/direct-upload-field";
import {
  ASSET_TYPE_LABELS,
  LICENSE_ORIGIN_LABELS,
  type LicenseOrigin,
} from "@/lib/domain/metadata";
import {
  acceptForAssetType,
  describeAllowedFiles,
  UPLOADABLE_ASSET_TYPES,
} from "@/lib/domain/media";
import type { AssetType } from "@/types/database";

const INITIAL_STATE: AssetActionState = {};

export function UploadAssetDialog({
  projectId,
  characters,
  disabled,
}: {
  projectId: string;
  characters: Array<{ id: string; name: string }>;
  disabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [assetType, setAssetType] = useState<AssetType>("CHARACTER");
  const [assetGroupId, setAssetGroupId] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [characterId, setCharacterId] = useState<string>("none");
  const [origin, setOrigin] = useState<LicenseOrigin>("ORIGINAL_STUDIO");
  const [state, formAction, isPending] = useActionState(
    uploadAssetAction,
    INITIAL_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      setCharacterId("none");
      setAssetGroupId(null);
      setFormKey((k) => k + 1);
      setOpen(false);
      router.refresh();
    }
  }, [state.success, router]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          disabled={disabled}
          title={
            disabled
              ? "Requiere rol de diseño, animación, edición, dirección o administración"
              : undefined
          }
        >
          <Upload className="h-4 w-4" />
          Subir Activo
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Subir Nuevo Activo a studio-assets</DialogTitle>
          <DialogDescription>
            El archivo se almacenará en el bucket privado{" "}
            <code className="font-mono text-foreground">studio-assets</code>{" "}
            como versión <code className="font-mono">v1 (DRAFT)</code> con
            metadatos obligatorios de procedencia y licencia.
          </DialogDescription>
        </DialogHeader>

        {state.error && (
          <div
            role="alert"
            className="rounded-lg border border-red-600/35 bg-red-50 p-3 text-sm text-red-800"
          >
            {state.error}
          </div>
        )}

        <form key={formKey} ref={formRef} action={formAction} className="space-y-4">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="assetGroupId" value={assetGroupId ?? ""} />
          <input type="hidden" name="type" value={assetType} />
          <input type="hidden" name="characterId" value={characterId} />
          <input type="hidden" name="origin" value={origin} />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="asset-name">Nombre del activo *</Label>
              <Input
                id="asset-name"
                name="name"
                placeholder="Ej. Set Estudio Michinoticiero (Principal)"
                required
                minLength={2}
                maxLength={140}
                disabled={isPending}
              />
            </div>

            <div className="space-y-2">
              <Label>Tipo de activo *</Label>
              <Select
                value={assetType}
                onValueChange={(v) => {
                  setAssetType(v as AssetType);
                  setAssetGroupId(null);
                }}
                disabled={isPending}
              >
                <SelectTrigger aria-label="Tipo de activo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UPLOADABLE_ASSET_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {ASSET_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {characters.length > 0 && (
            <div className="space-y-2">
              <Label>Asociar a ficha de personaje (opcional)</Label>
              <Select
                value={characterId}
                onValueChange={setCharacterId}
                disabled={isPending}
              >
                <SelectTrigger aria-label="Asociar a ficha de personaje (opcional)">
                  <SelectValue placeholder="Sin personaje asociado" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sin personaje asociado</SelectItem>
                  {characters.map((ch) => (
                    <SelectItem key={ch.id} value={ch.id}>
                      {ch.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <DirectUploadField
            key={assetType}
            id="asset-file"
            label="Archivo *"
            hint={describeAllowedFiles(assetType)}
            projectId={projectId}
            assetType={assetType}
            assetGroupId={assetGroupId}
            accept={acceptForAssetType(assetType)}
            required
            disabled={isPending}
            onUploaded={(f) => setAssetGroupId(f.assetGroupId)}
          />

          {/* Provenance & License (FR-013) */}
          <div className="space-y-3 rounded-lg border border-border bg-background/50 p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#126B47]" />
              <p className="text-xs font-semibold uppercase tracking-wider text-[#126B47]">
                Procedencia, Licencia y Consentimiento (Obligatorio)
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Origen del activo *</Label>
                <Select
                  value={origin}
                  onValueChange={(v) => setOrigin(v as LicenseOrigin)}
                  disabled={isPending}
                >
                  <SelectTrigger aria-label="Origen del activo">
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
                <Label htmlFor="asset-license-type">Tipo de licencia *</Label>
                <Input
                  id="asset-license-type"
                  name="licenseType"
                  placeholder="Ej. Propiedad intelectual interna / CC-BY 4.0"
                  required
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="asset-attribution">
                  Autor / Proveedor / Fuente *
                </Label>
                <Input
                  id="asset-attribution"
                  name="sourceAttribution"
                  placeholder="Ej. Equipo de Arte Interno - Michi Studio"
                  required
                  disabled={isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="asset-consent-notes">
                  Notas de derechos (opcional)
                </Label>
                <Input
                  id="asset-consent-notes"
                  name="consentNotes"
                  placeholder="Ej. Cesión comercial válida para TV/Web"
                  disabled={isPending}
                />
              </div>
            </div>

            <RealPersonConsentFields
              key={`consent-${assetType}`}
              idPrefix="asset"
              projectId={projectId}
              assetGroupId={assetGroupId}
              disabled={isPending}
              onUploaded={(f) => setAssetGroupId(f.assetGroupId)}
            />

            <label className="flex items-start gap-2.5 rounded-md border border-border/70 bg-background/70 p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                name="consentConfirmed"
                value="true"
                required
                disabled={isPending}
                className="mt-0.5 h-4 w-4 rounded border-input accent-[#FF6B2B]"
              />
              <span className="text-muted-foreground leading-relaxed">
                <strong className="text-foreground">
                  Confirmo procedencia y consentimiento:
                </strong>{" "}
                Declaro que contamos con los derechos, licencias y/o
                consentimiento necesarios para usar este archivo en la
                producción audiovisual.
              </span>
            </label>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Subiendo a Storage...
                </>
              ) : (
                "Subir activo v1"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
