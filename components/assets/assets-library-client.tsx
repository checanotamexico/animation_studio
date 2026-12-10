"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Box,
  CheckCircle2,
  FileAudio,
  Image as ImageIcon,
  Lock,
  Mic,
  Palette,
  ShieldCheck,
  Users,
} from "lucide-react";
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
  ASSET_STATUS_LABELS,
  ASSET_TYPE_LABELS,
  isAudioFormat,
  isImageFormat,
  LICENSE_ORIGIN_LABELS,
  parseLicenseInfo,
  parseLockedTraits,
  parseVoiceConfig,
  type LicenseOrigin,
} from "@/lib/domain/metadata";
import { isVideoFormat } from "@/lib/domain/media";
import { setCharacterStatusAction } from "@/app/actions/assets";
import { CreateCharacterDialog } from "@/components/assets/create-character-dialog";
import type { AssetStatus, AssetType, Tables } from "@/types/database";

export interface AssetGroupSummary {
  assetGroupId: string;
  name: string;
  type: AssetType;
  characterId: string | null;
  characterName: string | null;
  latestVersion: Tables<"assets">;
  latestSignedUrl: string | null;
  approvedVersionNumber: number | null;
  versionCount: number;
}

function assetStatusVariant(status: AssetStatus) {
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

export function AssetsLibraryClient({
  projectId,
  characters,
  assetGroups,
  characterAssetCounts,
  characterVersions,
  canEdit,
  canApprove,
}: {
  projectId: string;
  characters: Tables<"characters">[];
  assetGroups: AssetGroupSummary[];
  characterAssetCounts: Record<string, number>;
  characterVersions: Record<string, Tables<"character_versions">[]>;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [isStatusPending, startStatusTransition] = useTransition();
  const [statusError, setStatusError] = useState<string | null>(null);

  function changeCharacterStatus(
    characterId: string,
    status: "APPROVED" | "DRAFT",
  ) {
    setStatusError(null);
    startStatusTransition(async () => {
      const result = await setCharacterStatusAction({
        projectId,
        characterId,
        status,
      });
      if (result.error) {
        setStatusError(result.error);
        return;
      }
      router.refresh();
    });
  }

  const [activeTab, setActiveTab] = useState<"assets" | "characters">("assets");
  const [typeFilter, setTypeFilter] = useState<"ALL" | AssetType>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | AssetStatus>("ALL");

  const filteredGroups = assetGroups.filter((group) => {
    if (typeFilter !== "ALL" && group.type !== typeFilter) return false;
    if (statusFilter !== "ALL") {
      if (statusFilter === "APPROVED") {
        if (group.approvedVersionNumber === null) return false;
      } else if (group.latestVersion.status !== statusFilter) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Section Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("assets")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "assets"
              ? "bg-primary/15 text-[#132238] ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Box className="h-4 w-4" />
          Repositorio de Activos
          <Badge variant="outline" className="font-mono text-[10px]">
            {assetGroups.length}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("characters")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
            activeTab === "characters"
              ? "bg-primary/15 text-[#132238] ring-1 ring-primary/35"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          <Users className="h-4 w-4" />
          Fichas de Personajes
          <Badge variant="outline" className="font-mono text-[10px]">
            {characters.length}
          </Badge>
        </button>
      </div>

      {activeTab === "assets" ? (
        <div className="space-y-5">
          {/* Filters */}
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", "CHARACTER", "SET", "PROP", "AUDIO"] as const).map(
                (t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      typeFilter === t
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t === "ALL" ? "Todos" : ASSET_TYPE_LABELS[t]}
                  </button>
                ),
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", "APPROVED", "IN_REVIEW", "DRAFT"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-mono transition-colors cursor-pointer ${
                    statusFilter === s
                      ? "border-primary bg-primary/15 text-[#132238]"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {s === "ALL" ? "Estado: Todos" : s}
                </button>
              ))}
            </div>
          </div>

          {filteredGroups.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <Box className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  No hay activos que coincidan con el filtro
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Sube personajes, escenarios, props o audios al bucket privado{" "}
                  <code className="font-mono">studio-assets</code> capturando su
                  procedencia y licencia.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredGroups.map((group) => {
                const latest = group.latestVersion;
                const license = parseLicenseInfo(latest.license_info);
                const originLabel =
                  LICENSE_ORIGIN_LABELS[license.origin as LicenseOrigin] ??
                  license.origin;

                return (
                  <Card
                    key={group.assetGroupId}
                    className="flex flex-col overflow-hidden"
                  >
                    {/* Preview Header */}
                    <div className="relative flex h-44 items-center justify-center border-b border-border bg-background/80 overflow-hidden">
                      {group.latestSignedUrl && isImageFormat(latest.format) ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={group.latestSignedUrl}
                          alt={group.name}
                          className="h-full w-full object-cover"
                        />
                      ) : group.latestSignedUrl &&
                        isVideoFormat(latest.format) ? (
                        <video
                          src={group.latestSignedUrl}
                          muted
                          preload="metadata"
                          className="h-full w-full object-cover"
                        />
                      ) : isAudioFormat(latest.format) ? (
                        <div className="flex flex-col items-center gap-2 text-[#132238]">
                          <FileAudio className="h-10 w-10" />
                          <span className="font-mono text-xs text-muted-foreground">
                            {latest.format}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-2 text-muted-foreground">
                          <ImageIcon className="h-10 w-10" />
                          <span className="font-mono text-xs">
                            {latest.format ?? "Archivo privado"}
                          </span>
                        </div>
                      )}

                      <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
                        <Badge
                          variant="secondary"
                          className="border-white/15 bg-[#132238]/85 font-mono text-[10px] text-[#F7F4EE] backdrop-blur-xs"
                        >
                          {group.type}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="border-white/15 bg-[#132238]/85 font-mono text-[10px] text-white backdrop-blur-xs"
                        >
                          v{latest.version_number} ({group.versionCount}{" "}
                          {group.versionCount === 1 ? "ver." : "vers."})
                        </Badge>
                      </div>

                      {group.approvedVersionNumber !== null && (
                        <div className="absolute right-2.5 top-2.5">
                          <Badge
                            variant="success"
                            className="border-white/25 bg-[#1E9E6A] font-mono text-[10px] text-white"
                          >
                            <CheckCircle2 className="mr-1 h-3 w-3" />v
                            {group.approvedVersionNumber} APPROVED
                          </Badge>
                        </div>
                      )}
                    </div>

                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base leading-snug">
                          {group.name}
                        </CardTitle>
                        <Badge
                          variant={assetStatusVariant(latest.status)}
                          className="shrink-0 font-mono text-[10px]"
                        >
                          {ASSET_STATUS_LABELS[latest.status]}
                        </Badge>
                      </div>
                      {group.characterName && (
                        <CardDescription className="text-xs">
                          Personaje:{" "}
                          <span className="text-foreground">
                            {group.characterName}
                          </span>
                        </CardDescription>
                      )}
                    </CardHeader>

                    <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-1">
                      <div className="space-y-1 rounded-md border border-border bg-background/50 p-2.5 text-[11px]">
                        <p className="flex items-center gap-1 font-medium text-[#126B47]">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                          {license.license_type || "Licencia registrada"}
                        </p>
                        <p className="truncate text-muted-foreground">
                          Origen: {originLabel || "—"}
                        </p>
                        <p className="truncate text-muted-foreground">
                          Fuente: {license.source_attribution || "—"}
                        </p>
                      </div>

                      <Button
                        asChild
                        size="sm"
                        variant="outline"
                        className="w-full"
                      >
                        <Link
                          href={`/dashboard/projects/${projectId}/assets/${group.assetGroupId}`}
                        >
                          Historial, versiones y aprobación
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Characters Tab (FR-009) */
        <div>
          {characters.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <Users className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  Aún no hay fichas de personajes en este proyecto
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Crea fichas con rasgos bloqueados (paleta, vestimenta, estilo)
                  y configuración de voz para mantener la consistencia de
                  personajes.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {statusError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
                >
                  {statusError}
                </p>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                {characters.map((ch) => {
                  const traits = parseLockedTraits(ch.locked_traits);
                  const voice = parseVoiceConfig(ch.voice_config);
                  const assetCount = characterAssetCounts[ch.id] ?? 0;

                  return (
                    <Card key={ch.id}>
                      <CardHeader className="pb-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <CardTitle className="text-base">
                              {ch.name}
                            </CardTitle>
                            <CardDescription className="text-xs">
                              {assetCount}{" "}
                              {assetCount === 1
                                ? "versión de activo asociada"
                                : "versiones de activos asociadas"}
                            </CardDescription>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <Badge
                              variant="outline"
                              className="font-mono text-[10px]"
                            >
                              v{ch.version_number}
                            </Badge>
                            <Badge
                              variant={
                                ch.status === "APPROVED"
                                  ? "success"
                                  : "secondary"
                              }
                              className="text-[10px]"
                            >
                              {ch.status === "APPROVED"
                                ? "Aprobada"
                                : "Borrador"}
                            </Badge>
                            <Badge
                              variant="default"
                              className="font-mono text-[10px]"
                            >
                              <Lock className="mr-1 h-3 w-3" />
                              Rasgos Bloqueados
                            </Badge>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-2">
                          <CreateCharacterDialog
                            projectId={projectId}
                            disabled={!canEdit}
                            character={ch}
                          />
                          {canApprove && (
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                ch.status === "APPROVED" ? "outline" : "default"
                              }
                              disabled={isStatusPending}
                              onClick={() =>
                                changeCharacterStatus(
                                  ch.id,
                                  ch.status === "APPROVED"
                                    ? "DRAFT"
                                    : "APPROVED",
                                )
                              }
                            >
                              {ch.status === "APPROVED" ? (
                                "Reabrir ficha"
                              ) : (
                                <>
                                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                                  Aprobar ficha v{ch.version_number}
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-3 text-xs">
                        <div className="space-y-2 rounded-lg border border-border bg-background/50 p-3">
                          <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[10px] text-[#C84B14]">
                            <Palette className="h-3.5 w-3.5" />
                            Identidad Visual Bloqueada
                          </p>
                          <div className="space-y-1">
                            <p>
                              <span className="text-muted-foreground">
                                Paleta:{" "}
                              </span>
                              <span className="text-foreground">
                                {traits.color_palette || "—"}
                              </span>
                            </p>
                            <p>
                              <span className="text-muted-foreground">
                                Vestimenta base:{" "}
                              </span>
                              <span className="text-foreground">
                                {traits.base_outfit || "—"}
                              </span>
                            </p>
                            <p>
                              <span className="text-muted-foreground">
                                Estilo:{" "}
                              </span>
                              <span className="text-foreground">
                                {traits.visual_style || "—"}
                              </span>
                            </p>
                            {traits.do_not_change && (
                              <p className="pt-1 text-[#9A3412]/90">
                                <span className="font-semibold">
                                  Continuidad:{" "}
                                </span>
                                {traits.do_not_change}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5 rounded-lg border border-border bg-background/50 p-3">
                          <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[10px] text-[#132238]">
                            <Mic className="h-3.5 w-3.5" />
                            Configuración de Voz
                          </p>
                          <p>
                            <span className="text-muted-foreground">
                              Tono:{" "}
                            </span>
                            <span className="text-foreground">
                              {voice.tone || "—"}
                            </span>
                            {voice.pace ? ` · Ritmo: ${voice.pace}` : ""}
                            {voice.accent ? ` · ${voice.accent}` : ""}
                          </p>
                          {voice.reference_notes && (
                            <p className="text-muted-foreground">
                              Notas: {voice.reference_notes}
                            </p>
                          )}
                        </div>

                        {ch.description && (
                          <p className="text-muted-foreground">
                            {ch.description}
                          </p>
                        )}

                        <details className="rounded-lg border border-border bg-background/50 p-3">
                          <summary className="cursor-pointer font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">
                            Historial de versiones (
                            {(characterVersions[ch.id] ?? []).length})
                          </summary>
                          <ul className="mt-2 space-y-1">
                            {(characterVersions[ch.id] ?? []).map((version) => (
                              <li
                                key={version.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="font-mono">
                                  v{version.version_number}
                                </span>
                                <span className="text-muted-foreground">
                                  {version.status === "APPROVED"
                                    ? "Aprobada"
                                    : "Borrador"}
                                  {" · "}
                                  {new Date(version.created_at).toLocaleString(
                                    "es-MX",
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
