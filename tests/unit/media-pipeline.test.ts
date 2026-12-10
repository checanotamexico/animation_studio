import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  concatSegments,
  encodeMaster,
  encodeVertical,
  extractFrame,
  measureLoudness,
  probeMedia,
  renderSegment,
  runFfmpeg,
} from "@/lib/media/ffmpeg";
import { validateExportArtifacts } from "@/lib/media/export-validator";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import { validateMedia } from "@/lib/media/validation";
import {
  MASTER_16_9,
  SUBTITLE_LANGUAGE,
  THUMBNAIL_SPECS,
  VERTICAL_9_16,
} from "@/lib/export/presets";

function hasFfmpeg(): boolean {
  try {
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync(process.env.FFPROBE_PATH || "ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Pruebas de integración sintéticas con FFmpeg/ffprobe reales (WP-4.3).
// Verifican conformidad técnica; no sustituyen la revisión editorial humana.
// Se omiten automáticamente en entornos sin FFmpeg; en CI (`static`) siempre corren.
describe.skipIf(!hasFfmpeg())("pipeline de master y validación real con FFmpeg/ffprobe", () => {
  let dir = "";

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "aas-media-"));
    await runFfmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:d=1", "-frames:v", "1", path.join(dir, "concept.png")]);
    await runFfmpeg(["-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=22050", path.join(dir, "voice.wav")]);
    await runFfmpeg(["-f", "lavfi", "-i", "testsrc=s=640x360:r=24:d=1", "-pix_fmt", "yuv420p", path.join(dir, "clip.mp4")]);
  }, 60_000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("ensambla, normaliza y valida de extremo a extremo master, vertical, subtítulos, imágenes y manifiesto", async () => {
    const segs = [
      { durationSec: 2, visual: { kind: "image" as const, file: path.join(dir, "concept.png") }, audioFile: path.join(dir, "voice.wav") },
      { durationSec: 1.5, visual: { kind: "video" as const, file: path.join(dir, "clip.mp4") }, audioFile: path.join(dir, "voice.wav") },
      { durationSec: 1, visual: { kind: "slate" as const }, audioFile: null },
    ];
    const list: string[] = [];
    for (const [i, seg] of segs.entries()) {
      const out = path.join(dir, `seg-${i}.mp4`);
      await renderSegment(seg, out);
      list.push(`file '${out}'`);
    }
    writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
    await concatSegments(path.join(dir, "list.txt"), path.join(dir, "assembled.mp4"));

    const master = path.join(dir, "master.mp4");
    await encodeMaster(path.join(dir, "assembled.mp4"), master, MASTER_16_9);
    const probe = await probeMedia(master);
    expect(probe.durationSec).toBeGreaterThan(4.2);
    expect(probe.durationSec).toBeLessThan(4.8);

    const loudness = await measureLoudness(master);
    const report = validateMedia(probe, loudness, MASTER_16_9, { targetDurationSec: 4.5 });
    const failed = report.checks.filter((c) => !c.passed);
    expect(failed, JSON.stringify(failed)).toEqual([]);

    const vertical = path.join(dir, "vertical.mp4");
    await encodeVertical(master, vertical, VERTICAL_9_16);
    const vprobe = await probeMedia(vertical);
    const vreport = validateMedia(vprobe, await measureLoudness(vertical), VERTICAL_9_16);
    const vfailed = vreport.checks.filter((c) => !c.passed);
    expect(vfailed, JSON.stringify(vfailed)).toEqual([]);

    // Entregables auxiliares reales
    const thumbnail = path.join(dir, "thumbnail.jpg");
    const cover = path.join(dir, "cover.png");
    await extractFrame(master, thumbnail, { atSec: 1, ...THUMBNAIL_SPECS.landscape, jpegQuality: 3 });
    await extractFrame(vertical, cover, { atSec: 1, ...THUMBNAIL_SPECS.cover });

    const cues = buildSubtitleCues([
      { durationSec: 2, dialogue: "Bienvenidos a El Michinoticiero." },
      { durationSec: 1.5, dialogue: "Noticias breves del día." },
      { durationSec: 1, dialogue: null },
    ]);
    const srt = path.join(dir, "subtitles.srt");
    const vtt = path.join(dir, "subtitles.vtt");
    writeFileSync(srt, toSrt(cues), "utf8");
    writeFileSync(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE), "utf8");

    const bundle = path.join(dir, "paquete-produccion.json");
    writeFileSync(
      bundle,
      JSON.stringify({
        schema_version: "2.0.0",
        episode: { id: "ep-integration", number: 1, title: "Piloto sintético" },
        timeline: segs.map((s, idx) => ({ order_index: idx + 1, duration_sec: s.durationSec })),
        distribution_metadata: { language: SUBTITLE_LANGUAGE },
        checklist: { passed: true, checks: [] },
      }),
      "utf8",
    );

    const e2eValidation = await validateExportArtifacts({
      exportId: "integration-valid-1",
      correlationId: "ci-integration-valid-1",
      presetId: MASTER_16_9.id,
      source: "IN_APP",
      artifacts: {
        master: { localPath: master, contentType: "video/mp4", required: true },
        vertical: { localPath: vertical, contentType: "video/mp4", required: true },
        srt: { localPath: srt, contentType: "application/x-subrip", required: true },
        vtt: { localPath: vtt, contentType: "text/vtt", required: true },
        thumbnail: { localPath: thumbnail, contentType: "image/jpeg", required: true },
        cover: { localPath: cover, contentType: "image/png", required: true },
        bundle: { localPath: bundle, contentType: "application/json", required: true },
      },
      targetDurationSec: 4.5,
      plannedDurationSec: 4.5,
      expectedDialogueCount: 2,
    });

    expect(e2eValidation.report.blocking_failures, JSON.stringify(e2eValidation.report.blocking_failures)).toEqual([]);
    expect(e2eValidation.report.passed).toBe(true);
    expect(e2eValidation.report.observability.ffmpeg_version).toBeTruthy();
    expect(e2eValidation.report.observability.ffprobe_version).toBeTruthy();
    expect(e2eValidation.report.artifacts).toHaveLength(7);
    expect(e2eValidation.report.artifacts.every((a) => a.valid && Boolean(a.sha256))).toBe(true);
  }, 180_000);

  it("rechaza con diagnóstico accionable artefactos reales corruptos, sin audio o fuera de contrato", async () => {
    // 1. Video sin audio y con resolución incorrecta (640x360)
    const noAudio = path.join(dir, "invalid-no-audio.mp4");
    await runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
      noAudio,
    ]);

    // 2. Archivo MP4 truncado/corrupto (primeros 128 bytes del anterior)
    const truncated = path.join(dir, "invalid-truncated.mp4");
    writeFileSync(truncated, readFileSync(noAudio).subarray(0, 128));

    // 3. Subtítulo con bytes UTF-8 inválidos
    const badSrt = path.join(dir, "invalid.srt");
    writeFileSync(badSrt, Buffer.from([0x31, 0x0a, 0xff, 0xfe, 0x80]));

    const resNoAudio = await validateExportArtifacts({
      exportId: "integration-invalid-1",
      presetId: MASTER_16_9.id,
      artifacts: {
        master: { localPath: noAudio, contentType: "video/mp4", required: true },
        vertical: { localPath: truncated, contentType: "video/mp4", required: true },
        srt: { localPath: badSrt, contentType: "application/x-subrip", required: true },
        vtt: { localPath: path.join(dir, "missing.vtt"), contentType: "text/vtt", required: true },
        thumbnail: { localPath: path.join(dir, "missing.jpg"), contentType: "image/jpeg", required: true },
        cover: { localPath: path.join(dir, "missing.png"), contentType: "image/png", required: true },
      },
      targetDurationSec: 10,
      expectedDialogueCount: 1,
    });

    expect(resNoAudio.report.passed).toBe(false);
    expect(resNoAudio.report.status).toBe("FAILED");
    const masterFailedIds = resNoAudio.report.master.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(masterFailedIds).toEqual(expect.arrayContaining(["resolution", "fps", "audio", "target_duration"]));
    expect(resNoAudio.report.vertical.passed).toBe(false);
    expect(resNoAudio.report.subtitles.passed).toBe(false);
    expect(resNoAudio.report.blocking_failures.length).toBeGreaterThanOrEqual(5);
  }, 120_000);
});
