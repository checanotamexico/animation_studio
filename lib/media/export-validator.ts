import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { pipeline as streamPipeline } from "node:stream/promises";
import {
  getPresetOutputContract,
  type ArtifactKey,
  type ImageDeliverableContract,
  type ManifestDeliverableContract,
} from "@/lib/export/contracts";
import {
  EXPORT_FILE_LABELS,
  MASTER_16_9,
  SUBTITLE_LANGUAGE,
  VERTICAL_9_16,
  type ExportPresetDefinition,
} from "@/lib/export/presets";
import {
  detectAudioSilence,
  getMediaToolVersions,
  measureLoudness,
  probeImage,
  probeMedia,
  verifyMediaDecode,
  type MediaToolVersions,
} from "@/lib/media/ffmpeg";
import {
  validateSubtitleArtifact,
  validateSubtitlePairParity,
  type SubtitleValidationReport,
} from "@/lib/media/subtitle-validation";
import {
  applyBlockingPolicy,
  buildCheck,
  parseImageHeader,
  summarizeChecks,
  validateMedia,
  type DecodeIntegrityResult,
  type ImageProbe,
  type LoudnessMeasure,
  type MediaProbe,
  type SilenceAnalysis,
  type ValidationCheck,
  type ValidationReport,
} from "@/lib/media/validation";
import {
  resolveValidationPolicy,
  resolveValidationThresholds,
  type ValidationPolicy,
  type ValidationThresholds,
} from "@/lib/media/validation-config";

/**
 * Módulo aislado de inspección y validación audiovisual de extremo a extremo.
 *
 * Inspecciona los artefactos FINALES generados en disco (master 16:9, vertical
 * 9:16, subtítulos SRT/WebVTT, miniatura, portada y manifiesto/paquete JSON),
 * calcula checksums SHA-256, aplica política de bloqueo configurable y genera
 * un informe trazable y compatible con el contrato previo de `exports.validation`.
 */

export const VALIDATION_REPORT_SCHEMA_VERSION = "2.0.0" as const;

export const EDITORIAL_SCOPE_NOTE =
  "La validación automática verifica conformidad técnica e integridad sobre los artefactos finales; no sustituye la revisión editorial ni de calidad audiovisual humana.";

export type ExportValidationStatus = "PASSED" | "PASSED_WITH_WARNINGS" | "FAILED";

export interface ArtifactInput {
  /** Ruta local del archivo generado en disco. */
  localPath: string | null;
  /** Ruta lógica destino en Storage (opcional). */
  storagePath?: string | null;
  contentType: string;
  required?: boolean;
}

export interface ExportArtifactMap {
  master: ArtifactInput;
  vertical?: ArtifactInput;
  srt?: ArtifactInput;
  vtt?: ArtifactInput;
  thumbnail?: ArtifactInput;
  cover?: ArtifactInput;
  bundle?: ArtifactInput;
}

export interface ValidatedArtifactRecord {
  key: ArtifactKey;
  label: string;
  storage_path: string | null;
  content_type: string;
  required: boolean;
  exists: boolean;
  size_bytes: number;
  sha256: string | null;
  valid: boolean;
  error: string | null;
}

export interface ExportValidationObservability {
  export_id: string;
  correlation_id: string;
  preset_id: string;
  contract_version: string;
  source: "IN_APP" | "EXTERNAL" | string;
  ffmpeg_version: string | null;
  ffprobe_version: string | null;
  duration_ms: number;
  effective_parameters: {
    master_preset: string;
    vertical_preset: string | null;
    subtitle_language: string;
    target_duration_sec: number | null;
    planned_duration_sec: number | null;
    verify_decode_integrity: boolean;
    detect_accidental_silence: boolean;
  };
  thresholds: ValidationThresholds;
  policy: ValidationPolicy;
}

export interface ExportValidationSummary {
  total: number;
  passed: number;
  warnings: number;
  errors: number;
  blocking_errors: number;
}

export interface ExportValidationReport {
  schema_version: typeof VALIDATION_REPORT_SCHEMA_VERSION;
  /** Campo exigido por el trigger `enforce_export_update` en Postgres. */
  passed: boolean;
  status: ExportValidationStatus;
  checked_at: string;
  export_id: string;
  correlation_id: string;
  preset_id: string;
  contract_version: string;
  summary: ExportValidationSummary;
  master: ValidationReport;
  vertical: ValidationReport;
  subtitles: {
    passed: boolean;
    checks: ValidationCheck[];
    srt: SubtitleValidationReport | null;
    vtt: SubtitleValidationReport | null;
  };
  deliverables: ValidationCheck[];
  sync: ValidationCheck[];
  integrity: ValidationCheck[];
  checklist: ValidationReport;
  artifacts: ValidatedArtifactRecord[];
  blocking_failures: string[];
  warnings: string[];
  observability: ExportValidationObservability;
  editorial_scope_note: string;
}

export interface MediaInspectors {
  getVersions: () => Promise<MediaToolVersions>;
  probeMedia: (file: string) => Promise<MediaProbe>;
  measureLoudness: (file: string) => Promise<LoudnessMeasure | null>;
  verifyDecode: (file: string) => Promise<DecodeIntegrityResult>;
  detectSilence: (
    file: string,
    totalDurationSec: number,
    options: { noiseDb: number; minDurationSec: number },
  ) => Promise<SilenceAnalysis | null>;
  probeImage: (file: string) => Promise<ImageProbe | null>;
  sha256File: (file: string) => Promise<string>;
}

export interface ValidateExportArtifactsInput {
  exportId: string;
  correlationId?: string;
  presetId?: string;
  source?: "IN_APP" | "EXTERNAL" | string;
  artifacts: ExportArtifactMap;
  targetDurationSec?: number | null;
  plannedDurationSec?: number | null;
  expectedDialogueCount?: number;
  subtitleLanguage?: string;
  externalSubtitles?: { srt?: boolean; vtt?: boolean };
  checklist?: ValidationReport | null;
  pipelineWarnings?: string[];
  thresholds?: Partial<ValidationThresholds>;
  policy?: Partial<ValidationPolicy>;
  inspectors?: Partial<MediaInspectors>;
}

export interface ValidateExportArtifactsResult {
  report: ExportValidationReport;
  masterProbe: MediaProbe | null;
  masterLoudness: LoudnessMeasure | null;
  masterSilence: SilenceAnalysis | null;
  masterDecode: DecodeIntegrityResult | null;
  verticalProbe: MediaProbe | null;
  verticalLoudness: LoudnessMeasure | null;
  verticalSilence: SilenceAnalysis | null;
  verticalDecode: DecodeIntegrityResult | null;
  thumbnailProbe: ImageProbe | null;
  coverProbe: ImageProbe | null;
  masterSha256: string | null;
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await streamPipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

async function probeImageWithFallback(file: string): Promise<ImageProbe | null> {
  try {
    return await probeImage(file);
  } catch {
    try {
      const buf = await readFile(file);
      return parseImageHeader(buf);
    } catch {
      return null;
    }
  }
}

const DEFAULT_INSPECTORS: MediaInspectors = {
  getVersions: getMediaToolVersions,
  probeMedia,
  measureLoudness,
  verifyDecode: verifyMediaDecode,
  detectSilence: detectAudioSilence,
  probeImage: probeImageWithFallback,
  sha256File,
};

const SECRET_KEY_RE = /(token|secret|password|authorization|api[_-]?key|signed[_-]?url|bearer|cookie)/i;

/** Filtra recursivamente cualquier clave sensible antes de persistir o loguear observabilidad. */
export function sanitizeObservability<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeObservability(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_RE.test(key)) continue;
      out[key] = sanitizeObservability(val);
    }
    return out as T;
  }
  return value;
}

async function inspectArtifactFile(
  key: ArtifactKey,
  input: ArtifactInput | undefined,
  requiredByContract: boolean,
  hashFn: (file: string) => Promise<string>,
): Promise<ValidatedArtifactRecord> {
  const required = input?.required ?? requiredByContract;
  const label = EXPORT_FILE_LABELS[key] ?? key;
  const contentType = input?.contentType ?? "application/octet-stream";
  const storagePath = input?.storagePath ?? null;

  if (!input?.localPath) {
    return {
      key,
      label,
      storage_path: storagePath,
      content_type: contentType,
      required,
      exists: false,
      size_bytes: 0,
      sha256: null,
      valid: !required,
      error: required ? "artefacto requerido ausente" : null,
    };
  }

  try {
    const info = await stat(input.localPath);
    if (!info.isFile() || info.size <= 0) {
      return {
        key,
        label,
        storage_path: storagePath,
        content_type: contentType,
        required,
        exists: info.isFile(),
        size_bytes: info.size,
        sha256: null,
        valid: false,
        error: "archivo vacío (0 bytes)",
      };
    }
    const sha256 = await hashFn(input.localPath);
    return {
      key,
      label,
      storage_path: storagePath,
      content_type: contentType,
      required,
      exists: true,
      size_bytes: info.size,
      sha256,
      valid: true,
      error: null,
    };
  } catch (err) {
    return {
      key,
      label,
      storage_path: storagePath,
      content_type: contentType,
      required,
      exists: false,
      size_bytes: 0,
      sha256: null,
      valid: false,
      error: err instanceof Error ? `no se pudo leer el archivo (${err.message})` : "archivo inaccesible",
    };
  }
}

async function inspectVideoArtifact(
  localPath: string | null,
  record: ValidatedArtifactRecord,
  preset: ExportPresetDefinition,
  inspectors: MediaInspectors,
  thresholds: ValidationThresholds,
  policy: ValidationPolicy,
  extraOptions: {
    targetDurationSec?: number | null;
    plannedDurationSec?: number | null;
    masterDurationSec?: number | null;
  },
): Promise<{
  report: ValidationReport;
  probe: MediaProbe | null;
  loudness: LoudnessMeasure | null;
  silence: SilenceAnalysis | null;
  decode: DecodeIntegrityResult | null;
}> {
  if (!localPath || !record.exists || record.size_bytes <= 0) {
    const check = buildCheck({
      id: "container",
      label: `Artefacto ${preset.label}`,
      passed: false,
      detail: record.error ?? "archivo no encontrado o vacío",
      category: "container",
      expected: `archivo ${preset.format} > 0 bytes`,
      observed: record.error ?? "ausente",
      remediation: "Genera nuevamente el entregable y verifica espacio en disco y permisos.",
    });
    return {
      report: {
        passed: false,
        checks: [check],
        warningsCount: 0,
        errorsCount: 1,
        blockingErrorsCount: 1,
        presetId: preset.id,
        contractVersion: getPresetOutputContract(preset.id).contractVersion,
      },
      probe: null,
      loudness: null,
      silence: null,
      decode: null,
    };
  }

  let probe: MediaProbe;
  try {
    probe = await inspectors.probeMedia(localPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "ffprobe falló";
    const check = buildCheck({
      id: "container",
      label: `Contenedor legible (${preset.label})`,
      passed: false,
      detail: `no se pudo inspeccionar con ffprobe: ${msg}`,
      category: "container",
      expected: "contenedor MP4/MOV válido legible por ffprobe",
      observed: "error de lectura/contenedor corrupto",
      remediation: "El archivo está corrupto, truncado o no es un contenedor audiovisual válido.",
    });
    return {
      report: {
        passed: false,
        checks: [check],
        warningsCount: 0,
        errorsCount: 1,
        blockingErrorsCount: 1,
        presetId: preset.id,
        contractVersion: getPresetOutputContract(preset.id).contractVersion,
      },
      probe: null,
      loudness: null,
      silence: null,
      decode: null,
    };
  }

  // Asegurar que sizeBytes refleje el tamaño real en disco si ffprobe no lo reportó
  if (!probe.sizeBytes && record.size_bytes > 0) {
    probe = { ...probe, sizeBytes: record.size_bytes };
  }

  const [loudness, decode, silence] = await Promise.all([
    probe.audio ? inspectors.measureLoudness(localPath) : Promise.resolve(null),
    policy.verifyDecodeIntegrity ? inspectors.verifyDecode(localPath) : Promise.resolve(null),
    policy.detectAccidentalSilence && probe.audio && probe.durationSec > 0
      ? inspectors.detectSilence(localPath, probe.durationSec, {
          noiseDb: thresholds.silenceNoiseDb,
          minDurationSec: thresholds.silenceMinDurationSec,
        })
      : Promise.resolve(null),
  ]);

  const report = validateMedia(probe, loudness, preset, {
    ...extraOptions,
    decodeCheck: decode,
    silenceAnalysis: silence,
    thresholds,
    policy,
  });

  return { report, probe, loudness, silence, decode };
}

function validateImageDeliverable(
  spec: ImageDeliverableContract,
  record: ValidatedArtifactRecord,
  probe: ImageProbe | null,
): ValidationCheck[] {
  const checks: ValidationCheck[] = [];

  if (!record.exists || record.size_bytes <= 0) {
    checks.push(
      buildCheck({
        id: spec.key,
        label: `${spec.label}`,
        passed: !spec.required,
        severity: spec.required ? "error" : "warning",
        blocking: spec.required,
        detail: record.error ?? "archivo ausente",
        category: "deliverables",
        expected: `${spec.width}×${spec.height} ${spec.format.toUpperCase()} ≤ ${Math.round(spec.maxBytes / 1024)} KB`,
        observed: record.error ?? "ausente",
        remediation: `Genera ${spec.label} desde un cuadro válido del video.`,
      }),
    );
    return checks;
  }

  const sizeOk = record.size_bytes <= spec.maxBytes;
  const maxLabel =
    spec.maxBytes >= 1024 * 1024
      ? `${(spec.maxBytes / (1024 * 1024)).toFixed(0)} MB`
      : `${Math.round(spec.maxBytes / 1024)} KB`;

  checks.push(
    buildCheck({
      id: spec.key,
      label: `${spec.label} < ${maxLabel}`,
      passed: sizeOk,
      detail: `${Math.round(record.size_bytes / 1024)} KB`,
      category: "deliverables",
      expected: `> 0 B y ≤ ${maxLabel}`,
      observed: `${Math.round(record.size_bytes / 1024)} KB`,
      remediation: `Reduce la calidad/peso de ${spec.key} para quedar debajo de ${maxLabel}.`,
    }),
  );

  if (!probe) {
    checks.push(
      buildCheck({
        id: `${spec.key}_image_integrity`,
        label: `${spec.label}: imagen decodificable y dimensiones`,
        passed: false,
        detail: "no se pudo leer el encabezado/stream de imagen (archivo corrupto o formato incorrecto)",
        category: "deliverables",
        expected: `${spec.format.toUpperCase()} ${spec.width}×${spec.height}`,
        observed: "ilegible",
        remediation: `Re-extrae ${spec.key} en formato ${spec.format.toUpperCase()} a ${spec.width}×${spec.height}.`,
      }),
    );
  } else {
    const formatOk = probe.format.toLowerCase() === spec.format;
    const dimsOk = probe.width === spec.width && probe.height === spec.height;
    checks.push(
      buildCheck({
        id: `${spec.key}_dimensions`,
        label: `${spec.label}: formato y dimensiones ${spec.width}×${spec.height}`,
        passed: formatOk && dimsOk,
        detail: `${probe.format.toUpperCase()} ${probe.width}×${probe.height}`,
        category: "deliverables",
        expected: `${spec.format.toUpperCase()} ${spec.width}×${spec.height}`,
        observed: `${probe.format.toUpperCase()} ${probe.width}×${probe.height}`,
        remediation: `Exporta ${spec.key} exactamente a ${spec.width}×${spec.height} en ${spec.format.toUpperCase()}.`,
      }),
    );
  }

  return checks;
}

async function validateBundleDeliverable(
  spec: ManifestDeliverableContract,
  localPath: string | null,
  record: ValidatedArtifactRecord,
  expectedLanguage: string,
): Promise<ValidationCheck[]> {
  const checks: ValidationCheck[] = [];
  if (!localPath && !record.required) {
    return checks;
  }
  if (!localPath || !record.exists || record.size_bytes <= 0) {
    checks.push(
      buildCheck({
        id: "bundle_manifest",
        label: spec.label,
        passed: !record.required,
        severity: record.required ? "error" : "warning",
        blocking: record.required,
        detail: record.error ?? "manifiesto ausente o vacío",
        category: "deliverables",
        expected: "JSON válido > 0 bytes con campos obligatorios",
        observed: record.error ?? "ausente",
        remediation: "Verifica que `paquete-produccion.json` se haya generado y subido antes del render.",
      }),
    );
    return checks;
  }

  try {
    const raw = await readFile(localPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length === 0) {
      throw new Error("el manifiesto JSON debe ser un objeto no vacío");
    }
    const missing = spec.requiredFields.filter(
      (field) => !(field in parsed) || parsed[field] === null || parsed[field] === undefined,
    );
    const hasSchemaVersion = typeof parsed.schema_version === "string" && parsed.schema_version.trim().length > 0;
    const dist = (parsed.distribution_metadata ?? {}) as Record<string, unknown>;
    const langOk = !dist.language || String(dist.language).toLowerCase() === expectedLanguage.toLowerCase();

    checks.push(
      buildCheck({
        id: "bundle_manifest",
        label: `${spec.label}: estructura válida`,
        passed: missing.length === 0,
        severity: missing.length === 0 ? "info" : hasSchemaVersion ? "error" : "warning",
        blocking: missing.length > 0 && hasSchemaVersion,
        detail:
          missing.length === 0
            ? `JSON válido (${Math.round(record.size_bytes / 1024)} KB, schema ${String(parsed.schema_version ?? "?")})`
            : `faltan campos de trazabilidad: ${missing.join(", ")}`,
        category: "deliverables",
        expected: `JSON con ${spec.requiredFields.join(", ")}`,
        observed: missing.length === 0 ? "completo" : `faltan: ${missing.join(", ")}`,
        remediation: "Regenera el paquete de producción desde el plan completo del episodio.",
      }),
    );

    if (!langOk) {
      checks.push(
        buildCheck({
          id: "bundle_language",
          label: `Paquete de producción: idioma ${expectedLanguage}`,
          passed: false,
          severity: "warning",
          blocking: false,
          detail: `distribution_metadata.language = ${String(dist.language)}`,
          category: "deliverables",
          expected: expectedLanguage,
          observed: String(dist.language),
          remediation: `Actualiza el idioma del manifiesto a ${expectedLanguage}.`,
        }),
      );
    }
  } catch (err) {
    checks.push(
      buildCheck({
        id: "bundle_manifest",
        label: `${spec.label}: JSON válido`,
        passed: false,
        detail: err instanceof Error ? `JSON inválido: ${err.message}` : "JSON corrupto",
        category: "deliverables",
        expected: "JSON UTF-8 bien formado",
        observed: "error de parseo JSON",
        remediation: "Regenera el archivo `paquete-produccion.json`; el actual está corrupto o truncado.",
      }),
    );
  }

  return checks;
}

/**
 * Ejecuta la validación audiovisual completa sobre todos los artefactos finales
 * de una exportación.
 */
export async function validateExportArtifacts(
  input: ValidateExportArtifactsInput,
): Promise<ValidateExportArtifactsResult> {
  const startedAt = Date.now();
  const inspectors: MediaInspectors = { ...DEFAULT_INSPECTORS, ...input.inspectors };
  const thresholds = resolveValidationThresholds(input.thresholds);
  const policy = resolveValidationPolicy(input.policy);
  const contract = getPresetOutputContract(input.presetId ?? MASTER_16_9.id);
  const subtitleLanguage = input.subtitleLanguage ?? contract.subtitles?.language ?? SUBTITLE_LANGUAGE;
  const correlationId = input.correlationId ?? `export-${input.exportId}`;
  const requiredSet = new Set<ArtifactKey>(contract.deliverables.requiredArtifacts);

  // 1. Versiones de herramientas + inventario e integridad (existencia, tamaño > 0, SHA-256)
  const [versions, masterRec, verticalRec, srtRec, vttRec, thumbRec, coverRec, bundleRec] =
    await Promise.all([
      inspectors.getVersions(),
      inspectArtifactFile("master", input.artifacts.master, requiredSet.has("master"), inspectors.sha256File),
      inspectArtifactFile("vertical", input.artifacts.vertical, requiredSet.has("vertical"), inspectors.sha256File),
      inspectArtifactFile("srt", input.artifacts.srt, requiredSet.has("srt"), inspectors.sha256File),
      inspectArtifactFile("vtt", input.artifacts.vtt, requiredSet.has("vtt"), inspectors.sha256File),
      inspectArtifactFile("thumbnail", input.artifacts.thumbnail, requiredSet.has("thumbnail"), inspectors.sha256File),
      inspectArtifactFile("cover", input.artifacts.cover, requiredSet.has("cover"), inspectors.sha256File),
      inspectArtifactFile("bundle", input.artifacts.bundle, Boolean(input.artifacts.bundle?.required), inspectors.sha256File),
    ]);

  const artifacts: ValidatedArtifactRecord[] = [
    masterRec,
    ...(input.artifacts.vertical || requiredSet.has("vertical") ? [verticalRec] : []),
    ...(input.artifacts.srt || requiredSet.has("srt") ? [srtRec] : []),
    ...(input.artifacts.vtt || requiredSet.has("vtt") ? [vttRec] : []),
    ...(input.artifacts.thumbnail || requiredSet.has("thumbnail") ? [thumbRec] : []),
    ...(input.artifacts.cover || requiredSet.has("cover") ? [coverRec] : []),
    ...(input.artifacts.bundle ? [bundleRec] : []),
  ];

  // 2. Inspección audiovisual: Master 16:9 y Vertical 9:16
  const masterResult = await inspectVideoArtifact(
    input.artifacts.master.localPath,
    masterRec,
    MASTER_16_9,
    inspectors,
    thresholds,
    policy,
    {
      targetDurationSec: input.targetDurationSec ?? null,
      plannedDurationSec: input.plannedDurationSec ?? null,
    },
  );

  const verticalResult =
    input.artifacts.vertical || requiredSet.has("vertical")
      ? await inspectVideoArtifact(
          input.artifacts.vertical?.localPath ?? null,
          verticalRec,
          VERTICAL_9_16,
          inspectors,
          thresholds,
          policy,
          {
            masterDurationSec: masterResult.probe?.durationSec ?? null,
          },
        )
      : {
          report: { passed: true, checks: [] },
          probe: null,
          loudness: null,
          silence: null,
          decode: null,
        };

  // 3. Inspección de subtítulos (SRT y WebVTT)
  let srtReport: SubtitleValidationReport | null = null;
  let vttReport: SubtitleValidationReport | null = null;
  const subtitleChecks: ValidationCheck[] = [];

  if (input.artifacts.srt?.localPath && srtRec.exists && srtRec.size_bytes > 0) {
    const srtBuf = await readFile(input.artifacts.srt.localPath);
    srtReport = validateSubtitleArtifact({
      format: "srt",
      content: srtBuf,
      expectedLanguage: subtitleLanguage,
      videoDurationSec: masterResult.probe?.durationSec ?? null,
      expectedDialogueCount: input.expectedDialogueCount,
      isExternal: input.externalSubtitles?.srt,
      thresholds,
      policy,
    });
    subtitleChecks.push(...srtReport.checks);
  } else if (requiredSet.has("srt")) {
    subtitleChecks.push(
      buildCheck({
        id: "subtitle_srt_missing",
        label: `Subtítulos SRT (${subtitleLanguage})`,
        passed: false,
        detail: srtRec.error ?? "archivo SRT ausente o vacío",
        category: "subtitles",
        expected: "archivo .srt UTF-8 > 0 bytes",
        observed: srtRec.error ?? "ausente",
        remediation: "Genera el archivo SRT desde el diálogo o sube un .srt válido.",
      }),
    );
  }

  if (input.artifacts.vtt?.localPath && vttRec.exists && vttRec.size_bytes > 0) {
    const vttBuf = await readFile(input.artifacts.vtt.localPath);
    vttReport = validateSubtitleArtifact({
      format: "vtt",
      content: vttBuf,
      expectedLanguage: subtitleLanguage,
      videoDurationSec: masterResult.probe?.durationSec ?? null,
      expectedDialogueCount: input.expectedDialogueCount,
      isExternal: input.externalSubtitles?.vtt,
      thresholds,
      policy,
    });
    subtitleChecks.push(...vttReport.checks);
  } else if (requiredSet.has("vtt")) {
    subtitleChecks.push(
      buildCheck({
        id: "subtitle_vtt_missing",
        label: `Subtítulos WebVTT (${subtitleLanguage})`,
        passed: false,
        detail: vttRec.error ?? "archivo WebVTT ausente o vacío",
        category: "subtitles",
        expected: `archivo .vtt UTF-8 con Language: ${subtitleLanguage}`,
        observed: vttRec.error ?? "ausente",
        remediation: "Genera el archivo WebVTT desde el diálogo o sube un .vtt válido.",
      }),
    );
  }

  if (srtReport && vttReport) {
    subtitleChecks.push(validateSubtitlePairParity(srtReport, vttReport, policy));
  }

  const normalizedSubtitleChecks = applyBlockingPolicy(subtitleChecks, policy);
  const subtitleSummary = summarizeChecks(normalizedSubtitleChecks);

  // 4. Entregables auxiliares (miniatura, portada, paquete de producción)
  const [thumbnailProbe, coverProbe] = await Promise.all([
    input.artifacts.thumbnail?.localPath && thumbRec.exists && thumbRec.size_bytes > 0
      ? inspectors.probeImage(input.artifacts.thumbnail.localPath)
      : Promise.resolve(null),
    input.artifacts.cover?.localPath && coverRec.exists && coverRec.size_bytes > 0
      ? inspectors.probeImage(input.artifacts.cover.localPath)
      : Promise.resolve(null),
  ]);

  const rawDeliverablesChecks: ValidationCheck[] = [];
  if (contract.deliverables.thumbnail) {
    rawDeliverablesChecks.push(
      ...validateImageDeliverable(contract.deliverables.thumbnail, thumbRec, thumbnailProbe),
    );
  }
  if (contract.deliverables.cover) {
    rawDeliverablesChecks.push(
      ...validateImageDeliverable(contract.deliverables.cover, coverRec, coverProbe),
    );
  }
  if (contract.deliverables.bundle) {
    rawDeliverablesChecks.push(
      ...(await validateBundleDeliverable(
        contract.deliverables.bundle,
        input.artifacts.bundle?.localPath ?? null,
        bundleRec,
        subtitleLanguage,
      )),
    );
  }

  // Check resumen compatible con el identificador clásico `subtitles`
  rawDeliverablesChecks.push(
    buildCheck({
      id: "subtitles",
      label: `Subtítulos SRT y WebVTT (${subtitleLanguage})`,
      passed: subtitleSummary.passed && srtRec.size_bytes > 0 && vttRec.size_bytes > 0,
      detail:
        subtitleSummary.passed && srtRec.size_bytes > 0 && vttRec.size_bytes > 0
          ? `${srtReport?.cueCount ?? 0} subtítulo(s) validados`
          : normalizedSubtitleChecks
              .filter((c) => !c.passed && c.blocking !== false)
              .map((c) => `${c.label}: ${c.detail}`)
              .slice(0, 2)
              .join("; ") || "subtítulos incompletos o inválidos",
      category: "deliverables",
      expected: `SRT y WebVTT (${subtitleLanguage}) válidos > 0 bytes`,
      observed: `SRT ${srtRec.size_bytes} B, VTT ${vttRec.size_bytes} B`,
      remediation: "Revisa los errores detallados en la sección de subtítulos.",
    }),
  );

  // Advertencias de ensamble (p. ej. cortinilla de respaldo en una escena)
  for (const [idx, warn] of (input.pipelineWarnings ?? []).entries()) {
    rawDeliverablesChecks.push(
      buildCheck({
        id: `pipeline_warning_${idx + 1}`,
        label: "Aviso de ensamble",
        passed: false,
        severity: "warning",
        blocking: false,
        detail: warn,
        category: "deliverables",
        expected: "todas las escenas decodificadas sin respaldo",
        observed: warn,
        remediation: "Revisa la escena señalada antes de aprobar la entrega final.",
      }),
    );
  }

  const deliverablesChecks = applyBlockingPolicy(rawDeliverablesChecks, policy);

  // 5. Integridad global y checksums de todos los artefactos
  const missingRequired = artifacts.filter((a) => a.required && (!a.exists || a.size_bytes <= 0 || !a.sha256));
  const emptyOptional = artifacts.filter((a) => !a.required && a.exists && a.size_bytes <= 0);
  const rawIntegrityChecks: ValidationCheck[] = [
    buildCheck({
      id: "artifact_integrity",
      label: "Existencia, tamaño > 0 y SHA-256 de todos los artefactos",
      passed: missingRequired.length === 0 && emptyOptional.length === 0,
      detail:
        missingRequired.length === 0 && emptyOptional.length === 0
          ? `${artifacts.filter((a) => a.sha256).length} artefacto(s) verificados con SHA-256`
          : `artefactos inválidos: ${[...missingRequired, ...emptyOptional].map((a) => `${a.key} (${a.error ?? "vacío"})`).join(", ")}`,
      category: "integrity",
      expected: "todos los artefactos requeridos existen, tienen tamaño > 0 y checksum SHA-256",
      observed:
        missingRequired.length === 0 && emptyOptional.length === 0
          ? `${artifacts.length} OK`
          : `${missingRequired.length + emptyOptional.length} con error`,
      remediation: "Vuelve a ejecutar la exportación; algún entregable quedó truncado o sin generar.",
    }),
  ];
  const integrityChecks = applyBlockingPolicy(rawIntegrityChecks, policy);

  // Actualizar flag `valid` por artefacto según resultados específicos
  masterRec.valid = masterRec.valid && masterResult.report.passed;
  verticalRec.valid = verticalRec.valid && verticalResult.report.passed;
  srtRec.valid = srtRec.valid && (srtReport ? srtReport.passed : !srtRec.required);
  vttRec.valid = vttRec.valid && (vttReport ? vttReport.passed : !vttRec.required);
  thumbRec.valid =
    thumbRec.valid &&
    deliverablesChecks
      .filter((c) => c.id === "thumbnail" || c.id.startsWith("thumbnail_"))
      .every((c) => c.passed || c.blocking === false);
  coverRec.valid =
    coverRec.valid &&
    deliverablesChecks
      .filter((c) => c.id === "cover" || c.id.startsWith("cover_"))
      .every((c) => c.passed || c.blocking === false);
  bundleRec.valid =
    bundleRec.valid &&
    deliverablesChecks
      .filter((c) => c.id.startsWith("bundle_"))
      .every((c) => c.passed || c.blocking === false);

  // 6. Checklist previo
  const checklistChecks: ValidationCheck[] = (input.checklist?.checks ?? []).map((c) => ({
    ...c,
    category: c.category ?? ("checklist" as const),
    severity: c.passed ? ("info" as const) : c.severity ?? ("error" as const),
    blocking: c.passed ? false : c.blocking ?? true,
  }));
  if (input.checklist && !input.checklist.passed && checklistChecks.every((c) => c.passed)) {
    checklistChecks.push(
      buildCheck({
        id: "checklist_failed",
        label: "Lista de verificación previa a la exportación",
        passed: false,
        detail: "el checklist reportó fallo sin detalle individual",
        category: "checklist",
        expected: "checklist aprobado",
        observed: "no aprobado",
      }),
    );
  }
  const checklistReport: ValidationReport = {
    passed: checklistChecks.every((c) => c.passed || c.blocking === false),
    checks: checklistChecks,
  };

  // Vista consolidada de sincronización (extraída de master + vertical + subtítulos)
  const syncChecks: ValidationCheck[] = [
    ...masterResult.report.checks
      .filter((c) => c.category === "sync")
      .map((c) => ({ ...c, id: `master_${c.id}`, label: `Master · ${c.label}` })),
    ...verticalResult.report.checks
      .filter((c) => c.category === "sync")
      .map((c) => ({ ...c, id: `vertical_${c.id}`, label: `Vertical · ${c.label}` })),
    ...normalizedSubtitleChecks.filter((c) => c.id.endsWith("_timing") || c.id.endsWith("_bounds")),
  ];

  // Conteo global sin duplicar `syncChecks` (que es una vista proyectada) ni el check resumen `subtitles`
  const allUniqueChecks: ValidationCheck[] = [
    ...masterResult.report.checks,
    ...verticalResult.report.checks,
    ...normalizedSubtitleChecks,
    ...deliverablesChecks.filter((c) => c.id !== "subtitles"),
    ...integrityChecks,
    ...checklistReport.checks,
  ];
  const globalSummary = summarizeChecks(allUniqueChecks);

  const blockingFailures: string[] = [
    ...masterResult.report.checks
      .filter((c) => !c.passed && c.blocking !== false)
      .map((c) => `master: ${c.label} (${c.detail})`),
    ...verticalResult.report.checks
      .filter((c) => !c.passed && c.blocking !== false)
      .map((c) => `vertical: ${c.label} (${c.detail})`),
    ...normalizedSubtitleChecks
      .filter((c) => !c.passed && c.blocking !== false)
      .map((c) => `${c.label} (${c.detail})`),
    ...deliverablesChecks
      .filter((c) => c.id !== "subtitles" && !c.passed && c.blocking !== false)
      .map((c) => `${c.label} (${c.detail})`),
    ...integrityChecks
      .filter((c) => !c.passed && c.blocking !== false)
      .map((c) => `${c.label} (${c.detail})`),
    ...checklistReport.checks
      .filter((c) => !c.passed && c.blocking !== false)
      .map((c) => `${c.label} (${c.detail})`),
  ];

  const warningMessages: string[] = allUniqueChecks
    .filter((c) => !c.passed && c.blocking === false)
    .map((c) => `${c.label}: ${c.detail}`);

  const passed = blockingFailures.length === 0 && globalSummary.passed;
  const status: ExportValidationStatus = !passed
    ? "FAILED"
    : warningMessages.length > 0
      ? "PASSED_WITH_WARNINGS"
      : "PASSED";

  const observability = sanitizeObservability<ExportValidationObservability>({
    export_id: input.exportId,
    correlation_id: correlationId,
    preset_id: contract.presetId,
    contract_version: contract.contractVersion,
    source: input.source ?? "IN_APP",
    ffmpeg_version: versions.ffmpegVersion,
    ffprobe_version: versions.ffprobeVersion,
    duration_ms: Date.now() - startedAt,
    effective_parameters: {
      master_preset: MASTER_16_9.id,
      vertical_preset: input.artifacts.vertical || requiredSet.has("vertical") ? VERTICAL_9_16.id : null,
      subtitle_language: subtitleLanguage,
      target_duration_sec: input.targetDurationSec ?? null,
      planned_duration_sec: input.plannedDurationSec ?? null,
      verify_decode_integrity: policy.verifyDecodeIntegrity,
      detect_accidental_silence: policy.detectAccidentalSilence,
    },
    thresholds,
    policy,
  });

  const report: ExportValidationReport = {
    schema_version: VALIDATION_REPORT_SCHEMA_VERSION,
    passed,
    status,
    checked_at: new Date().toISOString(),
    export_id: input.exportId,
    correlation_id: correlationId,
    preset_id: contract.presetId,
    contract_version: contract.contractVersion,
    summary: {
      total: globalSummary.total,
      passed: globalSummary.passedCount,
      warnings: globalSummary.warningsCount,
      errors: globalSummary.errorsCount,
      blocking_errors: globalSummary.blockingErrorsCount,
    },
    master: masterResult.report,
    vertical: verticalResult.report,
    subtitles: {
      passed: subtitleSummary.passed,
      checks: normalizedSubtitleChecks,
      srt: srtReport,
      vtt: vttReport,
    },
    deliverables: deliverablesChecks,
    sync: syncChecks,
    integrity: integrityChecks,
    checklist: checklistReport,
    artifacts,
    blocking_failures: blockingFailures,
    warnings: warningMessages,
    observability,
    editorial_scope_note: EDITORIAL_SCOPE_NOTE,
  };

  return {
    report,
    masterProbe: masterResult.probe,
    masterLoudness: masterResult.loudness,
    masterSilence: masterResult.silence,
    masterDecode: masterResult.decode,
    verticalProbe: verticalResult.probe,
    verticalLoudness: verticalResult.loudness,
    verticalSilence: verticalResult.silence,
    verticalDecode: verticalResult.decode,
    thumbnailProbe,
    coverProbe,
    masterSha256: masterRec.sha256,
  };
}
