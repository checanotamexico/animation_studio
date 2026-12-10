import { SUBTITLE_LANGUAGE } from "@/lib/export/presets";
import {
  applyBlockingPolicy,
  buildCheck,
  summarizeChecks,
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
 * Validación automatizada de subtítulos SRT y WebVTT (codificación UTF-8,
 * sintaxis, sincronización, legibilidad básica e idioma solicitado).
 * Puro: sin E/S de disco.
 */

export type SubtitleFormat = "srt" | "vtt";

export interface ParsedSubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  lines: string[];
  rawTimestamp: string;
}

export interface SubtitleParseResult {
  format: SubtitleFormat;
  validSyntax: boolean;
  syntaxErrors: string[];
  languageHeader: string | null;
  cues: ParsedSubtitleCue[];
}

export interface SubtitleValidationReport extends ValidationReport {
  format: SubtitleFormat;
  cueCount: number;
  languageHeader: string | null;
  maxEndSec: number;
  hasBom: boolean;
  utf8Valid: boolean;
}

export interface ValidateSubtitleOptions {
  format: SubtitleFormat;
  content: Uint8Array | string;
  expectedLanguage?: string;
  videoDurationSec?: number | null;
  expectedDialogueCount?: number;
  isExternal?: boolean;
  thresholds?: Partial<ValidationThresholds>;
  policy?: Partial<ValidationPolicy>;
}

const SRT_TIME_RE =
  /^(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})(?:\s+.*)?$/;
const VTT_TIME_RE =
  /^(?:(\d{2}):)?(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(?:(\d{2}):)?(\d{2}):(\d{2})\.(\d{3})(?:\s+.*)?$/;

function toSeconds(h: string | undefined, m: string, s: string, ms: string): number | null {
  const hours = h ? Number(h) : 0;
  const mins = Number(m);
  const secs = Number(s);
  const millis = Number(ms);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(mins) ||
    !Number.isInteger(secs) ||
    !Number.isInteger(millis) ||
    mins > 59 ||
    secs > 59
  ) {
    return null;
  }
  return hours * 3600 + mins * 60 + secs + millis / 1000;
}

export function decodeUtf8Strict(input: Uint8Array | string): {
  valid: boolean;
  text: string;
  hasBom: boolean;
  hasReplacementChar: boolean;
  error?: string;
} {
  if (typeof input === "string") {
    const hasBom = input.startsWith("\uFEFF");
    const text = hasBom ? input.slice(1) : input;
    const hasReplacementChar = text.includes("\uFFFD");
    return {
      valid: !hasReplacementChar,
      text,
      hasBom,
      hasReplacementChar,
      error: hasReplacementChar ? "contiene carácter de reemplazo UTF-8 (U+FFFD)" : undefined,
    };
  }

  const hasBom =
    input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const raw = decoder.decode(hasBom ? input.subarray(3) : input);
    const hasReplacementChar = raw.includes("\uFFFD");
    return {
      valid: !hasReplacementChar,
      text: raw,
      hasBom,
      hasReplacementChar,
      error: hasReplacementChar ? "contiene carácter de reemplazo UTF-8 (U+FFFD)" : undefined,
    };
  } catch (err) {
    return {
      valid: false,
      text: "",
      hasBom,
      hasReplacementChar: false,
      error: err instanceof Error ? err.message : "secuencia de bytes UTF-8 inválida",
    };
  }
}

export function parseSrtContent(text: string): SubtitleParseResult {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) {
    return { format: "srt", validSyntax: true, syntaxErrors: [], languageHeader: null, cues: [] };
  }

  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedSubtitleCue[] = [];
  const syntaxErrors: string[] = [];

  for (const [blockIdx, rawBlock] of blocks.entries()) {
    const lines = rawBlock.split("\n").filter((l) => l.length > 0);
    if (lines.length < 3) {
      syntaxErrors.push(`bloque #${blockIdx + 1} incompleto (se esperan índice, tiempos y texto)`);
      continue;
    }

    const indexNum = Number(lines[0].trim());
    if (!Number.isInteger(indexNum) || indexNum <= 0) {
      syntaxErrors.push(`bloque #${blockIdx + 1}: índice inválido ("${lines[0]}")`);
      continue;
    }

    const timeMatch = SRT_TIME_RE.exec(lines[1].trim());
    if (!timeMatch) {
      syntaxErrors.push(`bloque #${indexNum}: marca de tiempo SRT inválida ("${lines[1]}")`);
      continue;
    }

    const startSec = toSeconds(timeMatch[1], timeMatch[2], timeMatch[3], timeMatch[4]);
    const endSec = toSeconds(timeMatch[5], timeMatch[6], timeMatch[7], timeMatch[8]);
    if (startSec === null || endSec === null) {
      syntaxErrors.push(`bloque #${indexNum}: segundos o minutos fuera de rango ("${lines[1]}")`);
      continue;
    }

    const textLines = lines.slice(2).map((l) => l.trim()).filter(Boolean);
    if (textLines.length === 0) {
      syntaxErrors.push(`bloque #${indexNum}: subtítulo sin texto`);
      continue;
    }

    cues.push({
      index: indexNum,
      startSec,
      endSec,
      lines: textLines,
      rawTimestamp: lines[1].trim(),
    });
  }

  return {
    format: "srt",
    validSyntax: syntaxErrors.length === 0,
    syntaxErrors,
    languageHeader: null,
    cues,
  };
}

export function parseWebVttContent(text: string): SubtitleParseResult {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const trimmedStart = normalized.trimStart();
  const syntaxErrors: string[] = [];
  const cues: ParsedSubtitleCue[] = [];

  if (!trimmedStart.startsWith("WEBVTT")) {
    return {
      format: "vtt",
      validSyntax: false,
      syntaxErrors: ["falta la cabecera obligatoria WEBVTT"],
      languageHeader: null,
      cues: [],
    };
  }

  const blocks = trimmedStart.trim().split(/\n{2,}/);
  const headerLines = (blocks[0] ?? "").split("\n");
  let languageHeader: string | null = null;
  for (const line of headerLines.slice(1)) {
    const langMatch = /^Language\s*:\s*(.+)$/i.exec(line.trim());
    if (langMatch) languageHeader = langMatch[1].trim();
  }

  let autoIdx = 0;
  for (const [blockOffset, rawBlock] of blocks.slice(1).entries()) {
    const lines = rawBlock.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;
    // Ignorar bloques NOTE / STYLE / REGION válidos de WebVTT
    if (/^(?:NOTE|STYLE|REGION)\b/.test(lines[0].trim())) continue;

    let timeLineIdx = 0;
    let cueIndex = autoIdx + 1;
    if (!lines[0].includes("-->")) {
      const maybeNum = Number(lines[0].trim());
      if (Number.isInteger(maybeNum) && maybeNum > 0) cueIndex = maybeNum;
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx];
    if (!timeLine) {
      syntaxErrors.push(`bloque VTT #${blockOffset + 1}: falta línea de tiempos`);
      continue;
    }

    const timeMatch = VTT_TIME_RE.exec(timeLine.trim());
    if (!timeMatch) {
      syntaxErrors.push(`bloque VTT #${blockOffset + 1}: marca de tiempo inválida ("${timeLine}")`);
      continue;
    }

    const startSec = toSeconds(timeMatch[1], timeMatch[2], timeMatch[3], timeMatch[4]);
    const endSec = toSeconds(timeMatch[5], timeMatch[6], timeMatch[7], timeMatch[8]);
    if (startSec === null || endSec === null) {
      syntaxErrors.push(`bloque VTT #${blockOffset + 1}: valores de tiempo fuera de rango`);
      continue;
    }

    const textLines = lines.slice(timeLineIdx + 1).map((l) => l.trim()).filter(Boolean);
    if (textLines.length === 0) {
      syntaxErrors.push(`bloque VTT #${cueIndex}: subtítulo sin texto`);
      continue;
    }

    autoIdx += 1;
    cues.push({
      index: cueIndex,
      startSec,
      endSec,
      lines: textLines,
      rawTimestamp: timeLine.trim(),
    });
  }

  return {
    format: "vtt",
    validSyntax: syntaxErrors.length === 0,
    syntaxErrors,
    languageHeader,
    cues,
  };
}

function normalizeLangTag(lang: string): string {
  return lang.trim().toLowerCase().replace(/_/g, "-");
}

export function validateSubtitleArtifact(
  options: ValidateSubtitleOptions,
): SubtitleValidationReport {
  const { format, content } = options;
  const expectedLanguage = options.expectedLanguage ?? SUBTITLE_LANGUAGE;
  const thresholds = resolveValidationThresholds(options.thresholds);
  const policy = resolveValidationPolicy(options.policy);
  const prefix = `subtitle_${format}`;
  const labelFmt = format === "srt" ? "SRT" : "WebVTT";
  const rawChecks: ValidationCheck[] = [];

  // 1. Codificación UTF-8
  const decoded = decodeUtf8Strict(content);
  rawChecks.push(
    buildCheck({
      id: `${prefix}_utf8`,
      label: `Subtítulos ${labelFmt}: codificación UTF-8`,
      passed: decoded.valid,
      detail: decoded.valid
        ? decoded.hasBom
          ? "UTF-8 válido (con BOM)"
          : "UTF-8 válido"
        : decoded.error ?? "UTF-8 inválido",
      category: "subtitles",
      expected: "UTF-8 válido sin caracteres corruptos",
      observed: decoded.valid ? (decoded.hasBom ? "UTF-8 + BOM" : "UTF-8") : decoded.error ?? "inválido",
      remediation: "Guarda el archivo de subtítulos en codificación UTF-8 sin caracteres corruptos.",
    }),
  );

  const parsed = decoded.valid
    ? format === "srt"
      ? parseSrtContent(decoded.text)
      : parseWebVttContent(decoded.text)
    : { format, validSyntax: false, syntaxErrors: ["no se pudo decodificar como UTF-8"], languageHeader: null, cues: [] };

  // 2. Sintaxis y formato
  rawChecks.push(
    buildCheck({
      id: `${prefix}_format`,
      label: `Subtítulos ${labelFmt}: formato y sintaxis`,
      passed: parsed.validSyntax,
      detail: parsed.validSyntax
        ? `${parsed.cues.length} bloque(s) válidos`
        : parsed.syntaxErrors.slice(0, 2).join("; "),
      category: "subtitles",
      expected: format === "srt" ? "bloques SRT válidos (HH:MM:SS,mmm)" : "cabecera WEBVTT y bloques válidos",
      observed: parsed.validSyntax ? `${parsed.cues.length} bloque(s)` : parsed.syntaxErrors[0] ?? "sintaxis inválida",
      remediation: `Corrige la sintaxis del archivo .${format} o vuelve a generarlo desde el guion.`,
    }),
  );

  // 3. Correspondencia de idioma (cabecera Language en WebVTT)
  if (format === "vtt") {
    const hasLang = Boolean(parsed.languageHeader);
    const langMatch =
      hasLang && normalizeLangTag(parsed.languageHeader!) === normalizeLangTag(expectedLanguage);
    const missingIsWarning = !hasLang && Boolean(options.isExternal);
    rawChecks.push(
      buildCheck({
        id: `${prefix}_language`,
        label: `Subtítulos WebVTT: idioma ${expectedLanguage}`,
        passed: langMatch,
        severity: missingIsWarning ? "warning" : "error",
        blocking: !missingIsWarning,
        detail: parsed.languageHeader ? `Language: ${parsed.languageHeader}` : "sin cabecera Language",
        category: "subtitles",
        expected: `Language: ${expectedLanguage}`,
        observed: parsed.languageHeader ?? "ausente",
        remediation: `Incluye la cabecera \`Language: ${expectedLanguage}\` en el archivo WebVTT.`,
      }),
    );
  }

  // 4. Presencia de contenido frente al diálogo del episodio
  const expectedDialogue = options.expectedDialogueCount ?? 0;
  const mustHaveCues = policy.requireSubtitlesWhenDialogueExists && expectedDialogue > 0;
  if (mustHaveCues || parsed.cues.length > 0) {
    rawChecks.push(
      buildCheck({
        id: `${prefix}_non_empty`,
        label: `Subtítulos ${labelFmt}: contenido generado`,
        passed: parsed.cues.length > 0,
        detail:
          parsed.cues.length > 0
            ? `${parsed.cues.length} subtítulo(s)`
            : `0 subtítulos para ${expectedDialogue} escena(s) con diálogo`,
        category: "subtitles",
        expected: expectedDialogue > 0 ? `≥ 1 subtítulo (${expectedDialogue} escena(s) con diálogo)` : "≥ 0",
        observed: `${parsed.cues.length} subtítulo(s)`,
        remediation: "Verifica que el diálogo de las escenas o el archivo externo no esté vacío.",
      }),
    );
  }

  // 5. Sincronización de timestamps (orden, duración positiva, solapamientos y límites)
  const timingErrors: string[] = [];
  let maxEndSec = 0;
  for (let i = 0; i < parsed.cues.length; i += 1) {
    const cue = parsed.cues[i];
    if (cue.startSec < 0 || cue.endSec <= cue.startSec) {
      timingErrors.push(`bloque #${cue.index}: rango inválido (${cue.startSec.toFixed(2)}s → ${cue.endSec.toFixed(2)}s)`);
    }
    if (i > 0) {
      const prev = parsed.cues[i - 1];
      if (cue.startSec < prev.startSec) {
        timingErrors.push(`bloque #${cue.index} fuera de orden`);
      } else if (cue.startSec + thresholds.subtitleOverlapToleranceSec < prev.endSec) {
        timingErrors.push(
          `bloque #${cue.index} solapa al anterior por ${(prev.endSec - cue.startSec).toFixed(2)} s`,
        );
      }
    }
    if (cue.endSec > maxEndSec) maxEndSec = cue.endSec;
  }

  rawChecks.push(
    buildCheck({
      id: `${prefix}_timing`,
      label: `Subtítulos ${labelFmt}: sincronización y orden`,
      passed: timingErrors.length === 0,
      detail: timingErrors.length === 0 ? "marcas crecientes sin solapamientos" : timingErrors.slice(0, 2).join("; "),
      category: "subtitles",
      expected: "start >= 0, end > start, sin retrocesos ni solapamientos",
      observed: timingErrors.length === 0 ? "válido" : timingErrors[0],
      remediation: "Ajusta las marcas de tiempo para que no se solapen ni retrocedan.",
    }),
  );

  const videoDuration = options.videoDurationSec ?? null;
  if (videoDuration !== null && videoDuration > 0 && parsed.cues.length > 0) {
    const maxAllowed = videoDuration + thresholds.subtitleEndOverflowToleranceSec;
    const withinVideo = maxEndSec <= maxAllowed;
    rawChecks.push(
      buildCheck({
        id: `${prefix}_bounds`,
        label: `Subtítulos ${labelFmt}: dentro de la duración del video`,
        passed: withinVideo,
        detail: `último subtítulo en ${maxEndSec.toFixed(2)} s (video ${videoDuration.toFixed(2)} s)`,
        category: "subtitles",
        expected: `≤ ${maxAllowed.toFixed(2)} s`,
        observed: `${maxEndSec.toFixed(2)} s`,
        remediation: "Recorta o resincroniza los subtítulos que exceden el final del master.",
      }),
    );
  }

  // 6. Legibilidad básica (longitud de línea, líneas por bloque, CPS, duración mínima)
  const readabilityIssues: string[] = [];
  for (const cue of parsed.cues) {
    const dur = cue.endSec - cue.startSec;
    if (cue.lines.length > thresholds.subtitleMaxLinesPerCue) {
      readabilityIssues.push(`#${cue.index}: ${cue.lines.length} líneas`);
    }
    const longestLine = cue.lines.reduce((m, l) => Math.max(m, l.length), 0);
    if (longestLine > thresholds.subtitleMaxLineLength) {
      readabilityIssues.push(`#${cue.index}: línea de ${longestLine} chars`);
    }
    const chars = cue.lines.join(" ").length;
    if (dur > 0) {
      const cps = chars / dur;
      if (cps > thresholds.subtitleMaxCharsPerSec) {
        readabilityIssues.push(`#${cue.index}: ${cps.toFixed(0)} chars/s`);
      }
      if (dur < thresholds.subtitleMinCueDurationSec) {
        readabilityIssues.push(`#${cue.index}: duración corta (${dur.toFixed(2)} s)`);
      }
    }
  }

  rawChecks.push(
    buildCheck({
      id: `${prefix}_readability`,
      label: `Subtítulos ${labelFmt}: legibilidad (≤${thresholds.subtitleMaxLineLength} chars, ≤${thresholds.subtitleMaxLinesPerCue} líneas, ≤${thresholds.subtitleMaxCharsPerSec} CPS)`,
      passed: readabilityIssues.length === 0,
      severity: "warning",
      blocking: false,
      detail:
        readabilityIssues.length === 0
          ? "dentro de parámetros de lectura"
          : `${readabilityIssues.length} alerta(s): ${readabilityIssues.slice(0, 3).join(", ")}`,
      category: "subtitles",
      expected: `≤${thresholds.subtitleMaxLineLength} chars/línea, ≤${thresholds.subtitleMaxLinesPerCue} líneas, ≤${thresholds.subtitleMaxCharsPerSec} CPS`,
      observed: readabilityIssues.length === 0 ? "conforme" : readabilityIssues[0],
      remediation: "Divide los bloques largos o aumenta el tiempo en pantalla para facilitar la lectura.",
    }),
  );

  const checks = applyBlockingPolicy(rawChecks, policy);
  const summary = summarizeChecks(checks);

  return {
    format,
    passed: summary.passed,
    checks,
    warningsCount: summary.warningsCount,
    errorsCount: summary.errorsCount,
    blockingErrorsCount: summary.blockingErrorsCount,
    cueCount: parsed.cues.length,
    languageHeader: parsed.languageHeader,
    maxEndSec,
    hasBom: decoded.hasBom,
    utf8Valid: decoded.valid,
  };
}

/** Verifica paridad entre SRT y WebVTT cuando ambos se entregan juntos. */
export function validateSubtitlePairParity(
  srtReport: SubtitleValidationReport,
  vttReport: SubtitleValidationReport,
  policyOverrides: Partial<ValidationPolicy> = {},
): ValidationCheck {
  const policy = resolveValidationPolicy(policyOverrides);
  const countMatches = srtReport.cueCount === vttReport.cueCount;
  const endDiff = Math.abs(srtReport.maxEndSec - vttReport.maxEndSec);
  const aligned = countMatches && endDiff <= 0.5;

  const check = buildCheck({
    id: "subtitle_srt_vtt_parity",
    label: "Paridad entre SRT y WebVTT",
    passed: aligned,
    severity: countMatches ? "warning" : "error",
    blocking: !countMatches,
    detail: aligned
      ? `${srtReport.cueCount} bloque(s) coincidentes`
      : `SRT tiene ${srtReport.cueCount} bloque(s) (fin ${srtReport.maxEndSec.toFixed(1)} s) vs WebVTT ${vttReport.cueCount} (fin ${vttReport.maxEndSec.toFixed(1)} s)`,
    category: "subtitles",
    expected: "mismo número de bloques y tiempos alineados (±0.5 s)",
    observed: `SRT=${srtReport.cueCount}, VTT=${vttReport.cueCount}, Δfin=${endDiff.toFixed(2)} s`,
    remediation: "Regenera ambos archivos de subtítulos desde la misma fuente para mantener paridad.",
  });

  return applyBlockingPolicy([check], policy)[0];
}
