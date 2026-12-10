/**
 * Subtítulos SRT y WebVTT (es-MX) a partir del diálogo de cada escena y su
 * duración en la línea de tiempo (PD-05). Puro: sin E/S.
 */

export interface SubtitleScene {
  durationSec: number;
  dialogue: string | null | undefined;
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  lines: string[];
}

const MAX_LINE = 42;
const MAX_LINES = 2;
const MIN_CUE_SEC = 1;

/** Parte un texto en líneas de hasta `MAX_LINE` caracteres sin cortar palabras. */
export function wrapLines(text: string, maxLine = MAX_LINE): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxLine) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Quita la etiqueta de personaje en mayúsculas ("MICHI: hola") solo si hay texto después. */
function cleanDialogue(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ");
}

export function buildSubtitleCues(scenes: SubtitleScene[]): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let cursor = 0;
  for (const scene of scenes) {
    const duration = Math.max(0, Number(scene.durationSec) || 0);
    const text = cleanDialogue(scene.dialogue ?? "");
    if (text && duration > 0) {
      const lines = wrapLines(text);
      const blocks: string[][] = [];
      for (let i = 0; i < lines.length; i += MAX_LINES) blocks.push(lines.slice(i, i + MAX_LINES));
      const totalChars = blocks.reduce((sum, b) => sum + b.join(" ").length, 0) || 1;
      let start = cursor;
      blocks.forEach((block, i) => {
        const share = (block.join(" ").length / totalChars) * duration;
        const end = i === blocks.length - 1 ? cursor + duration : Math.min(cursor + duration, start + Math.max(MIN_CUE_SEC, share));
        cues.push({ index: cues.length + 1, startSec: start, endSec: end, lines: block });
        start = end;
      });
    }
    cursor += duration;
  }
  return cues;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

export function formatTimestamp(totalSec: number, separator: "," | "."): string {
  const ms = Math.max(0, Math.round(totalSec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`;
}

export function toSrt(cues: SubtitleCue[]): string {
  return cues
    .map((c) => `${c.index}\n${formatTimestamp(c.startSec, ",")} --> ${formatTimestamp(c.endSec, ",")}\n${c.lines.join("\n")}\n`)
    .join("\n");
}

export function toWebVtt(cues: SubtitleCue[], language = "es-MX"): string {
  const body = cues
    .map((c) => `${c.index}\n${formatTimestamp(c.startSec, ".")} --> ${formatTimestamp(c.endSec, ".")}\n${c.lines.join("\n")}\n`)
    .join("\n");
  return `WEBVTT\nLanguage: ${language}\n\n${body}`;
}
