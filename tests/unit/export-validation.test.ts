import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACTIVE_PRESET_CONTRACTS,
  EXPORT_CONTRACT_SCHEMA_VERSION,
  getPresetOutputContract,
} from "@/lib/export/contracts";
import {
  EXPORT_PRESETS,
  MASTER_16_9,
  SUBTITLE_LANGUAGE,
  VERTICAL_9_16,
} from "@/lib/export/presets";
import {
  EDITORIAL_SCOPE_NOTE,
  sanitizeObservability,
  validateExportArtifacts,
  VALIDATION_REPORT_SCHEMA_VERSION,
  type MediaInspectors,
} from "@/lib/media/export-validator";
import {
  decodeUtf8Strict,
  validateSubtitleArtifact,
  validateSubtitlePairParity,
} from "@/lib/media/subtitle-validation";
import { buildSubtitleCues, toSrt, toWebVtt } from "@/lib/media/subtitles";
import {
  parseFfprobeJson,
  parseImageHeader,
  parseMediaToolVersion,
  parseSilenceDetectOutput,
  validateMedia,
  type MediaProbe,
} from "@/lib/media/validation";
import {
  resolveValidationPolicy,
  resolveValidationThresholds,
} from "@/lib/media/validation-config";

const MB = 1024 * 1024;
const tempDirs: string[] = [];

function createTempDir(prefix = "aas-val-test-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/** Construye un PNG mínimo válido (firma + chunk IHDR) con dimensiones arbitrarias. */
function makeMinimalPng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // color type RGB
  return buf;
}

/** Construye un JPEG mínimo válido (SOI + SOF0 + EOI) con dimensiones arbitrarias. */
function makeMinimalJpeg(width: number, height: number): Buffer {
  const buf = Buffer.alloc(17);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4); // length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3; // components
  buf[15] = 0xff;
  buf[16] = 0xd9; // EOI
  return buf;
}

function validMasterProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    durationSec: 60,
    sizeBytes: 100 * MB,
    bitRateKbps: 14200,
    nbStreams: 2,
    startTimeSec: 0,
    video: {
      codec: "h264",
      profile: "High",
      width: 1920,
      height: 1080,
      pixFmt: "yuv420p",
      fps: 30,
      avgFps: 30,
      bitRateKbps: 14000,
      durationSec: 60,
      startTimeSec: 0,
      displayAspectRatio: "16:9",
      sampleAspectRatio: "1:1",
      rotationDeg: 0,
    },
    audio: {
      codec: "aac",
      sampleRate: 48000,
      channels: 2,
      bitRateKbps: 320,
      durationSec: 60,
      startTimeSec: 0,
      channelLayout: "stereo",
    },
    ...overrides,
  };
}

function validVerticalProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    ...validMasterProbe(),
    sizeBytes: 80 * MB,
    bitRateKbps: 11200,
    video: {
      ...validMasterProbe().video!,
      width: 1080,
      height: 1920,
      bitRateKbps: 11000,
      displayAspectRatio: "9:16",
    },
    ...overrides,
  };
}

const GOOD_LOUDNESS = { integratedLufs: -14.1, truePeakDbtp: -1.4, lra: 6.2 };
const GOOD_DECODE = { ok: true, errorCount: 0, errors: [] };
const GOOD_SILENCE = {
  segments: [],
  totalSilenceSec: 0,
  maxSilenceSec: 0,
  silenceRatio: 0,
  noiseDb: -50,
  minDurationSec: 2,
};

describe("contratos de salida por preset", () => {
  it("cada preset vigente tiene un contrato versionado y verificable", () => {
    expect(ACTIVE_PRESET_CONTRACTS).toHaveLength(EXPORT_PRESETS.length);
    for (const preset of EXPORT_PRESETS) {
      const contract = getPresetOutputContract(preset.id);
      expect(contract.contractVersion).toBe(EXPORT_CONTRACT_SCHEMA_VERSION);
      expect(contract.presetId).toBe(preset.id);
      expect(contract.container.extension).toBeTruthy();
      expect(contract.deliverables.requiredArtifacts.length).toBeGreaterThan(0);
    }
    expect(getPresetOutputContract("MASTER_16_9").video?.orientation).toBe("landscape");
    expect(getPresetOutputContract("VERTICAL_9_16").video?.orientation).toBe("portrait");
    expect(getPresetOutputContract("VERTICAL_9_16").video?.maxDurationSec).toBe(90);
    expect(getPresetOutputContract("MASTER_1080P_MP4").canonicalPresetId).toBe("MASTER_16_9");
    expect(getPresetOutputContract("MASTER_1080P_MP4").legacy).toBe(true);
  });
});

describe("configuración de umbrales y política", () => {
  it("lee umbrales y política desde variables de entorno con respaldo seguro", () => {
    const thresholds = resolveValidationThresholds(
      {},
      {
        EXPORT_VALIDATION_DURATION_TOLERANCE_RATIO: "0.15",
        EXPORT_VALIDATION_AV_SYNC_MAX_DRIFT_SEC: "0.5",
        EXPORT_VALIDATION_SILENCE_NOISE_DB: "-45",
        EXPORT_VALIDATION_SUBTITLE_MAX_CPS: "30",
        EXPORT_VALIDATION_LOUDNESS_TOLERANCE_LU: "invalid",
      },
    );
    expect(thresholds.durationToleranceRatio).toBe(0.15);
    expect(thresholds.avSyncMaxDurationDriftSec).toBe(0.5);
    expect(thresholds.silenceNoiseDb).toBe(-45);
    expect(thresholds.subtitleMaxCharsPerSec).toBe(30);
    expect(thresholds.loudnessToleranceLu).toBe(1);

    const policy = resolveValidationPolicy(
      {},
      {
        EXPORT_VALIDATION_STRICT_WARNINGS: "true",
        EXPORT_VALIDATION_BLOCKING_CHECKS: "subtitle_srt_readability,audio_bitrate",
      },
    );
    expect(policy.treatWarningsAsBlocking).toBe(true);
    expect(policy.blockingWarningIds).toEqual(["subtitle_srt_readability", "audio_bitrate"]);
  });
});

describe("validación audiovisual detallada (video, audio, sync, decode y silencio)", () => {
  it("detecta errores de decodificación, orientación rotada, relación de aspecto y desfase A/V", () => {
    const probe = validMasterProbe({
      video: {
        ...validMasterProbe().video!,
        rotationDeg: 90,
        displayAspectRatio: "4:3",
        durationSec: 60.0,
        startTimeSec: 0.0,
      },
      audio: {
        ...validMasterProbe().audio!,
        durationSec: 59.1,
        startTimeSec: 0.35,
      },
    });
    const report = validateMedia(probe, GOOD_LOUDNESS, MASTER_16_9, {
      decodeCheck: { ok: false, errorCount: 2, errors: ["Invalid NAL unit size", "moov atom truncated"] },
      plannedDurationSec: 55,
    });
    const failedIds = report.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(report.passed).toBe(false);
    expect(failedIds).toEqual(
      expect.arrayContaining([
        "decode_integrity",
        "orientation",
        "aspect_ratio",
        "av_sync_duration",
        "av_sync_start",
        "scene_plan_duration",
      ]),
    );
    const decodeCheck = report.checks.find((c) => c.id === "decode_integrity");
    expect(decodeCheck?.expected).toContain("0 errores");
    expect(decodeCheck?.remediation).toBeTruthy();
  });

  it("distingue silencio accidental advertencia vs bloqueo y clipping digital duro", () => {
    const warnReport = validateMedia(validMasterProbe(), GOOD_LOUDNESS, MASTER_16_9, {
      silenceAnalysis: {
        segments: [{ startSec: 10, endSec: 40, durationSec: 30 }],
        totalSilenceSec: 30,
        maxSilenceSec: 30,
        silenceRatio: 0.5,
        noiseDb: -50,
        minDurationSec: 2,
      },
    });
    const silenceCheck = warnReport.checks.find((c) => c.id === "audio_silence");
    expect(silenceCheck?.passed).toBe(false);
    expect(silenceCheck?.severity).toBe("warning");
    expect(silenceCheck?.blocking).toBe(false);
    expect(warnReport.passed).toBe(true);
    expect(warnReport.warningsCount).toBe(1);

    // Con política estricta, la advertencia se vuelve bloqueante
    const strictReport = validateMedia(validMasterProbe(), GOOD_LOUDNESS, MASTER_16_9, {
      silenceAnalysis: {
        segments: [{ startSec: 10, endSec: 40, durationSec: 30 }],
        totalSilenceSec: 30,
        maxSilenceSec: 30,
        silenceRatio: 0.5,
        noiseDb: -50,
        minDurationSec: 2,
      },
      policy: { treatWarningsAsBlocking: true },
    });
    expect(strictReport.passed).toBe(false);

    // Silencio >= 90% y clipping >= 0 dBTP bloquean siempre
    const blockReport = validateMedia(
      validMasterProbe(),
      { integratedLufs: -14.0, truePeakDbtp: 0.4, lra: 4 },
      MASTER_16_9,
      {
        silenceAnalysis: {
          segments: [{ startSec: 0, endSec: 58, durationSec: 58 }],
          totalSilenceSec: 58,
          maxSilenceSec: 58,
          silenceRatio: 0.96,
          noiseDb: -50,
          minDurationSec: 2,
        },
      },
    );
    expect(blockReport.passed).toBe(false);
    expect(blockReport.checks.find((c) => c.id === "audio_silence")?.blocking).toBe(true);
    expect(blockReport.checks.find((c) => c.id === "true_peak")?.detail).toContain("clipping");
  });

  it("no permite degradar checks críticos de contenedor o decodificación", () => {
    const probe = validMasterProbe({ formatName: "matroska,webm" });
    const report = validateMedia(probe, GOOD_LOUDNESS, MASTER_16_9, {
      decodeCheck: { ok: false, errorCount: 1, errors: ["corrupt frame"] },
      policy: { nonBlockingCheckIds: ["container", "decode_integrity"] },
    });
    expect(report.passed).toBe(false);
    expect(report.checks.find((c) => c.id === "container")?.blocking).toBe(true);
    expect(report.checks.find((c) => c.id === "decode_integrity")?.blocking).toBe(true);
  });

  it("valida alineación de duración entre vertical 9:16 y master (tope 90 s)", () => {
    const vProbe = validVerticalProbe({ durationSec: 40 });
    const badAlign = validateMedia(vProbe, GOOD_LOUDNESS, VERTICAL_9_16, {
      masterDurationSec: 60,
    });
    expect(badAlign.checks.find((c) => c.id === "vertical_duration_alignment")?.passed).toBe(false);

    const cappedVertical = validVerticalProbe({ durationSec: 90 });
    const goodCapped = validateMedia(cappedVertical, GOOD_LOUDNESS, VERTICAL_9_16, {
      masterDurationSec: 120,
    });
    expect(goodCapped.checks.find((c) => c.id === "vertical_duration_alignment")?.passed).toBe(true);
  });

  it("parsea salida de silencedetect (incluyendo silencio abierto hasta EOF), versiones y encabezados de imagen", () => {
    const stderr = [
      "[silencedetect @ 0x1] silence_start: 1.5",
      "[silencedetect @ 0x1] silence_end: 4.5 | silence_duration: 3.0",
      "[silencedetect @ 0x1] silence_start: 7.0",
    ].join("\n");
    const analysis = parseSilenceDetectOutput(stderr, 10, { noiseDb: -50, minDurationSec: 2 });
    expect(analysis.segments).toHaveLength(2);
    expect(analysis.totalSilenceSec).toBeCloseTo(6.0, 2);
    expect(analysis.silenceRatio).toBeCloseTo(0.6, 2);

    const ver = parseMediaToolVersion("ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023");
    expect(ver.version).toBe("6.1.1-3ubuntu5");

    const png = parseImageHeader(makeMinimalPng(1080, 1920));
    expect(png).toMatchObject({ format: "png", width: 1080, height: 1920 });
    const jpg = parseImageHeader(makeMinimalJpeg(1280, 720));
    expect(jpg).toMatchObject({ format: "jpg", width: 1280, height: 720 });
    expect(parseImageHeader(Buffer.from("not an image"))).toBeNull();

    const ffprobe = parseFfprobeJson({
      format: { format_name: "mov,mp4", duration: "10.0", size: "5000", nb_streams: 2, start_time: "0.000000" },
      streams: [
        {
          codec_type: "video",
          codec_name: "h264",
          width: 1920,
          height: 1080,
          duration: "10.0",
          start_time: "0.0",
          display_aspect_ratio: "16:9",
          side_data_list: [{ rotation: -90 }],
        },
        {
          codec_type: "audio",
          codec_name: "aac",
          sample_rate: "48000",
          channels: 2,
          duration: "9.98",
          start_time: "0.0",
          channel_layout: "stereo",
        },
      ],
    });
    expect(ffprobe.video?.rotationDeg).toBe(-90);
    expect(ffprobe.video?.durationSec).toBe(10);
    expect(ffprobe.audio?.channelLayout).toBe("stereo");
  });
});

describe("validación de subtítulos (SRT y WebVTT)", () => {
  it("aprueba subtítulos válidos en UTF-8 con acentos de es-MX", () => {
    const cues = buildSubtitleCues([
      { durationSec: 4, dialogue: "¡Hola, michis! Bienvenidos al noticiero." },
      { durationSec: 5, dialogue: "Hoy revisamos las noticias de México con precisión." },
    ]);
    const srt = validateSubtitleArtifact({
      format: "srt",
      content: Buffer.from(toSrt(cues), "utf8"),
      expectedLanguage: SUBTITLE_LANGUAGE,
      videoDurationSec: 9,
      expectedDialogueCount: 2,
    });
    const vtt = validateSubtitleArtifact({
      format: "vtt",
      content: Buffer.from(toWebVtt(cues, SUBTITLE_LANGUAGE), "utf8"),
      expectedLanguage: SUBTITLE_LANGUAGE,
      videoDurationSec: 9,
      expectedDialogueCount: 2,
    });
    expect(srt.passed).toBe(true);
    expect(vtt.passed).toBe(true);
    expect(vtt.languageHeader).toBe("es-MX");
    expect(validateSubtitlePairParity(srt, vtt).passed).toBe(true);
  });

  it("rechaza UTF-8 corrupto, sintaxis inválida, idioma incorrecto y desbordamiento de tiempo", () => {
    expect(decodeUtf8Strict(Buffer.from([0xff, 0xfe, 0x80])).valid).toBe(false);

    const badUtf8 = validateSubtitleArtifact({
      format: "srt",
      content: Buffer.from([0x31, 0x0a, 0xff, 0xfe]),
      expectedLanguage: "es-MX",
    });
    expect(badUtf8.passed).toBe(false);
    expect(badUtf8.checks.find((c) => c.id === "subtitle_srt_utf8")?.passed).toBe(false);

    const badVtt = validateSubtitleArtifact({
      format: "vtt",
      content: "WEBVTT\nLanguage: en-US\n\n1\n00:00:05.000 --> 00:00:04.000\nMal orden\n\n2\n00:00:03.000 --> 00:00:25.000\nDesborda\n",
      expectedLanguage: "es-MX",
      videoDurationSec: 10,
    });
    expect(badVtt.passed).toBe(false);
    expect(badVtt.checks.find((c) => c.id === "subtitle_vtt_language")?.passed).toBe(false);
    expect(badVtt.checks.find((c) => c.id === "subtitle_vtt_timing")?.passed).toBe(false);
    expect(badVtt.checks.find((c) => c.id === "subtitle_vtt_bounds")?.passed).toBe(false);
  });

  it("reporta legibilidad como advertencia no bloqueante y detecta disparidad SRT/VTT", () => {
    const fastSrt =
      "1\n00:00:00,000 --> 00:00:01,000\nEsta línea supera por mucho los cuarenta y dos caracteres recomendados para lectura cómoda.\n";
    const report = validateSubtitleArtifact({
      format: "srt",
      content: fastSrt,
      expectedLanguage: "es-MX",
      videoDurationSec: 5,
    });
    expect(report.passed).toBe(true);
    expect(report.warningsCount).toBe(1);
    expect(report.checks.find((c) => c.id === "subtitle_srt_readability")?.blocking).toBe(false);

    const vttTwoCues = validateSubtitleArtifact({
      format: "vtt",
      content:
        "WEBVTT\nLanguage: es-MX\n\n1\n00:00:00.000 --> 00:00:02.000\nUno\n\n2\n00:00:02.000 --> 00:00:04.000\nDos\n",
      expectedLanguage: "es-MX",
      videoDurationSec: 5,
    });
    const parity = validateSubtitlePairParity(report, vttTwoCues);
    expect(parity.passed).toBe(false);
    expect(parity.blocking).toBe(true);
  });
});

describe("orquestador validateExportArtifacts (entregables, integridad y observabilidad)", () => {
  function setupValidWorkspace() {
    const dir = createTempDir();
    const master = path.join(dir, "master.mp4");
    const vertical = path.join(dir, "vertical.mp4");
    const srt = path.join(dir, "subtitles.srt");
    const vtt = path.join(dir, "subtitles.vtt");
    const thumbnail = path.join(dir, "thumbnail.jpg");
    const cover = path.join(dir, "cover.png");
    const bundle = path.join(dir, "paquete-produccion.json");

    writeFileSync(master, Buffer.from("fake-master-mp4-bytes"));
    writeFileSync(vertical, Buffer.from("fake-vertical-mp4-bytes"));
    const cues = buildSubtitleCues([{ durationSec: 10, dialogue: "Buenas noches, michis." }]);
    writeFileSync(srt, toSrt(cues), "utf8");
    writeFileSync(vtt, toWebVtt(cues, SUBTITLE_LANGUAGE), "utf8");
    writeFileSync(thumbnail, makeMinimalJpeg(1280, 720));
    writeFileSync(cover, makeMinimalPng(1080, 1920));
    writeFileSync(
      bundle,
      JSON.stringify({
        schema_version: "2.0.0",
        episode: { id: "ep-1" },
        timeline: [{ order_index: 1 }],
        distribution_metadata: { language: "es-MX" },
        checklist: { passed: true, checks: [] },
      }),
      "utf8",
    );

    const inspectors: Partial<MediaInspectors> = {
      getVersions: async () => ({
        ffmpegVersion: "6.1.1",
        ffprobeVersion: "6.1.1",
        ffmpegBanner: "ffmpeg version 6.1.1",
        ffprobeBanner: "ffprobe version 6.1.1",
      }),
      probeMedia: async (file) =>
        file.includes("vertical") ? validVerticalProbe({ durationSec: 60 }) : validMasterProbe({ durationSec: 60 }),
      measureLoudness: async () => GOOD_LOUDNESS,
      verifyDecode: async () => GOOD_DECODE,
      detectSilence: async () => GOOD_SILENCE,
      probeImage: async (file) => parseImageHeader(readFileSync(file)),
    };

    return { dir, master, vertical, srt, vtt, thumbnail, cover, bundle, inspectors };
  }

  it("aprueba un paquete completo y genera informe trazable con checksums SHA-256", async () => {
    const ws = setupValidWorkspace();
    const res = await validateExportArtifacts({
      exportId: "exp-123",
      correlationId: "export-exp-123-v1",
      presetId: MASTER_16_9.id,
      source: "IN_APP",
      artifacts: {
        master: { localPath: ws.master, storagePath: "ws/exports/ep/v1/master.mp4", contentType: "video/mp4", required: true },
        vertical: { localPath: ws.vertical, storagePath: "ws/exports/ep/v1/vertical.mp4", contentType: "video/mp4", required: true },
        srt: { localPath: ws.srt, storagePath: "ws/exports/ep/v1/sub.srt", contentType: "application/x-subrip", required: true },
        vtt: { localPath: ws.vtt, storagePath: "ws/exports/ep/v1/sub.vtt", contentType: "text/vtt", required: true },
        thumbnail: { localPath: ws.thumbnail, storagePath: "ws/exports/ep/v1/thumb.jpg", contentType: "image/jpeg", required: true },
        cover: { localPath: ws.cover, storagePath: "ws/exports/ep/v1/cover.png", contentType: "image/png", required: true },
        bundle: { localPath: ws.bundle, storagePath: "ws/exports/ep/v1/bundle.json", contentType: "application/json", required: true },
      },
      targetDurationSec: 60,
      plannedDurationSec: 60,
      expectedDialogueCount: 1,
      inspectors: ws.inspectors,
    });

    expect(res.report.schema_version).toBe(VALIDATION_REPORT_SCHEMA_VERSION);
    expect(res.report.passed).toBe(true);
    expect(res.report.status).toBe("PASSED");
    expect(res.report.summary.blocking_errors).toBe(0);
    expect(res.report.summary.warnings).toBe(0);
    expect(res.report.artifacts).toHaveLength(7);
    expect(res.report.artifacts.every((a) => a.exists && a.size_bytes > 0 && /^[0-9a-f]{64}$/.test(a.sha256 ?? ""))).toBe(true);
    expect(res.report.observability.ffmpeg_version).toBe("6.1.1");
    expect(res.report.observability.correlation_id).toBe("export-exp-123-v1");
    expect(res.report.editorial_scope_note).toBe(EDITORIAL_SCOPE_NOTE);
    expect(res.masterSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("marca PASSED_WITH_WARNINGS ante advertencias no bloqueantes (sin bloquear publicación)", async () => {
    const ws = setupValidWorkspace();
    const res = await validateExportArtifacts({
      exportId: "exp-warn",
      presetId: MASTER_16_9.id,
      artifacts: {
        master: { localPath: ws.master, contentType: "video/mp4", required: true },
        vertical: { localPath: ws.vertical, contentType: "video/mp4", required: true },
        srt: { localPath: ws.srt, contentType: "application/x-subrip", required: true },
        vtt: { localPath: ws.vtt, contentType: "text/vtt", required: true },
        thumbnail: { localPath: ws.thumbnail, contentType: "image/jpeg", required: true },
        cover: { localPath: ws.cover, contentType: "image/png", required: true },
        bundle: { localPath: ws.bundle, contentType: "application/json", required: true },
      },
      pipelineWarnings: ["Escena #2: se usó cortinilla de respaldo."],
      inspectors: ws.inspectors,
    });

    expect(res.report.passed).toBe(true);
    expect(res.report.status).toBe("PASSED_WITH_WARNINGS");
    expect(res.report.summary.warnings).toBeGreaterThanOrEqual(1);
    expect(res.report.warnings[0]).toContain("cortinilla");
  });

  it("bloquea cuando faltan artefactos, hay imágenes/JSON corruptos o archivos truncados a 0 bytes", async () => {
    const ws = setupValidWorkspace();
    writeFileSync(ws.thumbnail, makeMinimalJpeg(640, 360)); // dimensiones incorrectas
    writeFileSync(ws.cover, Buffer.alloc(0)); // archivo vacío / truncado
    writeFileSync(ws.bundle, "{json-corrupto", "utf8"); // manifiesto corrupto

    const res = await validateExportArtifacts({
      exportId: "exp-fail",
      presetId: MASTER_16_9.id,
      artifacts: {
        master: { localPath: ws.master, contentType: "video/mp4", required: true },
        vertical: { localPath: path.join(ws.dir, "inexistente.mp4"), contentType: "video/mp4", required: true },
        srt: { localPath: ws.srt, contentType: "application/x-subrip", required: true },
        vtt: { localPath: ws.vtt, contentType: "text/vtt", required: true },
        thumbnail: { localPath: ws.thumbnail, contentType: "image/jpeg", required: true },
        cover: { localPath: ws.cover, contentType: "image/png", required: true },
        bundle: { localPath: ws.bundle, contentType: "application/json", required: true },
      },
      inspectors: ws.inspectors,
    });

    expect(res.report.passed).toBe(false);
    expect(res.report.status).toBe("FAILED");
    expect(res.report.blocking_failures.length).toBeGreaterThanOrEqual(4);
    expect(res.report.artifacts.find((a) => a.key === "vertical")?.valid).toBe(false);
    expect(res.report.artifacts.find((a) => a.key === "cover")?.valid).toBe(false);
    expect(res.report.artifacts.find((a) => a.key === "bundle")?.valid).toBe(false);
    expect(res.report.artifacts.find((a) => a.key === "thumbnail")?.valid).toBe(false);
  });

  it("sanitizeObservability nunca conserva tokens ni secretos", () => {
    const sanitized = sanitizeObservability({
      export_id: "exp-1",
      accessToken: "secret-jwt",
      nested: { api_key: "sk-123", signedUrl: "https://example.com?token=abc", safe: "ok" },
    });
    expect(JSON.stringify(sanitized)).not.toContain("secret-jwt");
    expect(JSON.stringify(sanitized)).not.toContain("sk-123");
    expect(JSON.stringify(sanitized)).not.toContain("https://example.com");
    expect((sanitized as { nested: { safe: string } }).nested.safe).toBe("ok");
  });
});
