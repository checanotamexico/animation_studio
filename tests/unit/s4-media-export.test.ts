import { describe, expect, it } from "vitest";
import { consentProblem } from "@/lib/domain/metadata";
import {
  buildAssetUploadPath,
  isAssetUploadPathFor,
  isPreviewableModel,
  mediaCategoryOf,
  resolveMediaForAssetType,
} from "@/lib/domain/media";
import { buildExportChecklist, licenseGaps } from "@/lib/export/checklist";
import { MASTER_16_9, VERTICAL_9_16 } from "@/lib/export/presets";
import {
  buildSubtitleCues,
  formatTimestamp,
  toSrt,
  toWebVtt,
  wrapLines,
} from "@/lib/media/subtitles";
import {
  parseFfprobeJson,
  parseFrameRate,
  parseLoudnormOutput,
  validateMedia,
  type MediaProbe,
} from "@/lib/media/validation";

const MB = 1024 * 1024;
const WS = "10000000-0000-4000-a000-000000000001";
const PROJECT = "20000000-0000-4000-a000-000000000001";
const GROUP = "70000000-0000-4000-a000-000000000001";

describe("resolveMediaForAssetType", () => {
  it("decide el MIME por la extensión, no por el navegador", () => {
    const res = resolveMediaForAssetType("RENDER", "toma-final.MOV", 10 * MB);
    expect(res.media).toMatchObject({ category: "video", contentType: "video/quicktime" });
  });

  it("rechaza formatos que no corresponden al tipo de activo", () => {
    expect(resolveMediaForAssetType("AUDIO", "voz.mp4", MB).error).toMatch(/no permitido/);
    expect(resolveMediaForAssetType("CHARACTER", "sin-extension", MB).error).toMatch(/extensión/);
    expect(resolveMediaForAssetType("CHARACTER", "vacio.png", 0).error).toMatch(/vacío/);
  });

  it("aplica el límite de tamaño de cada categoría", () => {
    expect(resolveMediaForAssetType("RENDER", "video.mp4", 500 * MB).media).toBeDefined();
    expect(resolveMediaForAssetType("RENDER", "video.mp4", 501 * MB).error).toMatch(/supera/);
    expect(resolveMediaForAssetType("CHARACTER", "ficha.png", 26 * MB).error).toMatch(/supera/);
  });

  it("acepta modelos 3D y subtítulos", () => {
    expect(resolveMediaForAssetType("MODEL_3D", "gato.glb", MB).media?.contentType).toBe(
      "model/gltf-binary",
    );
    expect(resolveMediaForAssetType("SUBTITLE", "ep1.vtt", 1024).media?.contentType).toBe(
      "text/vtt",
    );
  });
});

describe("categorías de vista previa", () => {
  it("identifica video, modelo y subtítulo", () => {
    expect(mediaCategoryOf("video/webm")).toBe("video");
    expect(mediaCategoryOf("application/octet-stream", "rig.fbx")).toBe("model");
    expect(mediaCategoryOf("text/vtt")).toBe("subtitle");
    expect(isPreviewableModel("model/gltf-binary")).toBe(true);
    expect(isPreviewableModel("application/octet-stream", "rig.fbx")).toBe(false);
  });
});

describe("rutas de carga directa", () => {
  it("acepta solo la ruta emitida para el grupo", () => {
    const path = buildAssetUploadPath(WS, PROJECT, GROUP, "fondo.png", 1765000000000, "abcdef12");
    expect(isAssetUploadPathFor(path, WS, PROJECT, GROUP)).toBe(true);
    expect(isAssetUploadPathFor(path, WS, PROJECT, "70000000-0000-4000-a000-000000000002")).toBe(
      false,
    );
    expect(isAssetUploadPathFor(`${WS}/${PROJECT}/${GROUP}/../otro.png`, WS, PROJECT, GROUP)).toBe(
      false,
    );
    expect(
      isAssetUploadPathFor(`${WS}/${PROJECT}/${GROUP}/1765000000000-ZZZZZZZZ-a.png`, WS, PROJECT, GROUP),
    ).toBe(false);
  });
});

describe("consentProblem", () => {
  const today = "2026-12-10";
  it("acepta licencias sin persona real", () => {
    expect(consentProblem({ consent_confirmed: true }, today)).toBeNull();
    expect(consentProblem(null, today)).toBeNull();
  });

  it("bloquea consentimiento sin confirmar", () => {
    expect(consentProblem({ consent_confirmed: false }, today)).toMatch(/sin confirmar/);
  });

  it("exige documento, alcance y vigencia para personas reales", () => {
    const base = {
      represents_real_person: true,
      consent_document_uri: `${WS}/consent.pdf`,
      consent_scope: "Voz del conductor, solo uso interno",
    };
    expect(consentProblem(base, today)).toBeNull();
    expect(consentProblem({ ...base, consent_document_uri: "" }, today)).toMatch(/documento/);
    expect(consentProblem({ ...base, consent_scope: " " }, today)).toMatch(/alcance/);
    expect(consentProblem({ ...base, consent_valid_until: "2026-12-09" }, today)).toMatch(/venció/);
    expect(consentProblem({ ...base, consent_valid_until: "2026-12-10" }, today)).toBeNull();
    expect(consentProblem({ ...base, consent_valid_until: "mañana" }, today)).toMatch(/fecha/);
  });
});

describe("subtítulos", () => {
  it("parte líneas sin cortar palabras", () => {
    const lines = wrapLines("uno dos tres cuatro cinco seis", 10);
    expect(lines).toEqual(["uno dos", "tres", "cuatro", "cinco seis"]);
    expect(lines.every((l) => l.length <= 10)).toBe(true);
  });

  it("formatea marcas de tiempo SRT y WebVTT", () => {
    expect(formatTimestamp(3723.456, ",")).toBe("01:02:03,456");
    expect(formatTimestamp(0, ".")).toBe("00:00:00.000");
  });

  it("coloca cada diálogo en el tramo de su escena", () => {
    const cues = buildSubtitleCues([
      { durationSec: 5, dialogue: "Hola, michis." },
      { durationSec: 4, dialogue: null },
      { durationSec: 6, dialogue: "Estas son las noticias del día." },
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ index: 1, startSec: 0, endSec: 5 });
    expect(cues[1]).toMatchObject({ index: 2, startSec: 9, endSec: 15 });

    const srt = toSrt(cues);
    expect(srt).toContain("00:00:09,000 --> 00:00:15,000");
    const vtt = toWebVtt(cues);
    expect(vtt.startsWith("WEBVTT\nLanguage: es-MX")).toBe(true);
    expect(vtt).toContain("00:00:09.000 --> 00:00:15.000");
  });

  it("divide diálogos largos en bloques de dos líneas dentro de la escena", () => {
    const long = "palabra ".repeat(40).trim();
    const cues = buildSubtitleCues([{ durationSec: 10, dialogue: long }]);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every((c) => c.lines.length <= 2)).toBe(true);
    expect(cues[cues.length - 1].endSec).toBe(10);
  });
});

function goodProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    durationSec: 90,
    sizeBytes: 150 * MB,
    bitRateKbps: 14500,
    video: {
      codec: "h264",
      profile: "High",
      width: 1920,
      height: 1080,
      pixFmt: "yuv420p",
      fps: 30,
      avgFps: 30,
      bitRateKbps: 14000,
    },
    audio: { codec: "aac", sampleRate: 48000, channels: 2, bitRateKbps: 320 },
    ...overrides,
  };
}

describe("validateMedia", () => {
  const loud = { integratedLufs: -14.2, truePeakDbtp: -1.3, lra: 5 };

  it("aprueba un master conforme a PD-05", () => {
    const report = validateMedia(goodProbe(), loud, MASTER_16_9, { targetDurationSec: 90 });
    expect(report.checks.filter((c) => !c.passed)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("detecta resolución, fps, sonoridad y duración fuera de especificación", () => {
    const probe = goodProbe({
      durationSec: 120,
      video: { ...goodProbe().video!, width: 1280, height: 720, fps: 25, avgFps: 25 },
    });
    const report = validateMedia(
      probe,
      { integratedLufs: -20, truePeakDbtp: 0.5, lra: null },
      MASTER_16_9,
      { targetDurationSec: 90 },
    );
    const failed = report.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(report.passed).toBe(false);
    expect(failed).toEqual(
      expect.arrayContaining(["resolution", "fps", "loudness", "true_peak", "target_duration"]),
    );
  });

  it("marca audio en silencio y falta de medición", () => {
    const silent = validateMedia(
      goodProbe(),
      { integratedLufs: Number.NEGATIVE_INFINITY, truePeakDbtp: Number.NEGATIVE_INFINITY, lra: null },
      MASTER_16_9,
    );
    expect(silent.checks.find((c) => c.id === "loudness")?.detail).toBe("audio en silencio");
    expect(validateMedia(goodProbe(), null, MASTER_16_9).passed).toBe(false);
  });

  it("limita la vertical a 90 s", () => {
    const vertical = goodProbe({
      durationSec: 95,
      video: { ...goodProbe().video!, width: 1080, height: 1920, bitRateKbps: 11000 },
    });
    const report = validateMedia(vertical, loud, VERTICAL_9_16);
    expect(report.checks.find((c) => c.id === "max_duration")?.passed).toBe(false);
  });
});

describe("parsers de ffprobe y loudnorm", () => {
  it("convierte fracciones de cuadros por segundo", () => {
    expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
    expect(parseFrameRate("30/0")).toBeNull();
    expect(parseFrameRate("25")).toBe(25);
    expect(parseFrameRate(undefined)).toBeNull();
  });

  it("ignora la portada incrustada y lee las pistas reales", () => {
    const probe = parseFfprobeJson({
      format: { format_name: "mov,mp4", duration: "12.5", size: "1000", bit_rate: "14000000" },
      streams: [
        { codec_type: "video", codec_name: "mjpeg", width: 1280, height: 720 },
        {
          codec_type: "video",
          codec_name: "h264",
          profile: "High",
          width: 1920,
          height: 1080,
          pix_fmt: "yuv420p",
          r_frame_rate: "30/1",
          avg_frame_rate: "30/1",
          bit_rate: "13500000",
        },
        { codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2 },
      ],
    });
    expect(probe.durationSec).toBe(12.5);
    expect(probe.bitRateKbps).toBe(14000);
    expect(probe.video).toMatchObject({ codec: "h264", width: 1920, fps: 30, bitRateKbps: 13500 });
    expect(probe.audio).toMatchObject({ codec: "aac", sampleRate: 48000, channels: 2 });
  });

  it("lee el bloque JSON de loudnorm", () => {
    const stderr = `[Parsed_loudnorm_0 @ 0x1]\n{\n "input_i" : "-14.03",\n "input_tp" : "-1.20",\n "input_lra" : "3.10",\n "input_thresh" : "-24.1"\n}\n`;
    expect(parseLoudnormOutput(stderr)).toEqual({
      integratedLufs: -14.03,
      truePeakDbtp: -1.2,
      lra: 3.1,
    });
    expect(parseLoudnormOutput('{ "input_i" : "-inf", "input_tp" : "-inf" }')).toMatchObject({
      integratedLufs: Number.NEGATIVE_INFINITY,
    });
    expect(parseLoudnormOutput("sin json")).toBeNull();
  });
});

describe("checklist de exportación", () => {
  const completeLicense = {
    origin: "ORIGINAL",
    license_type: "Propia",
    source_attribution: "Estudio",
    consent_confirmed: true,
  };

  it("aprueba un episodio completo", () => {
    const report = buildExportChecklist({
      scenes: [
        { orderIndex: 1, durationSec: 45, hasDialogue: true, hasOfficialVisual: true, hasAudio: true },
        { orderIndex: 2, durationSec: 45, hasDialogue: false, hasOfficialVisual: true, hasAudio: false },
      ],
      assets: [{ name: "Michi", versionNumber: 2, licenseInfo: completeLicense }],
      targetDurationSec: 90,
      openCriticalDefects: 0,
      today: "2026-12-10",
    });
    expect(report.passed).toBe(true);
    expect(report.checks.map((c) => c.id)).toEqual([
      "official_outputs",
      "dialogue_audio",
      "licenses",
      "consent",
      "critical_defects",
      "planned_duration",
    ]);
  });

  it("señala cada faltante con su detalle", () => {
    const report = buildExportChecklist({
      scenes: [
        { orderIndex: 1, durationSec: 30, hasDialogue: true, hasOfficialVisual: false, hasAudio: false },
      ],
      assets: [
        { name: "Fondo", versionNumber: 1, licenseInfo: { origin: "ORIGINAL" } },
        {
          name: "Voz real",
          versionNumber: 1,
          licenseInfo: { ...completeLicense, represents_real_person: true },
        },
      ],
      targetDurationSec: 90,
      openCriticalDefects: 2,
      today: "2026-12-10",
    });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(report.passed).toBe(false);
    expect(byId.official_outputs.detail).toContain("#1");
    expect(byId.dialogue_audio.passed).toBe(false);
    expect(byId.licenses.detail).toContain("Fondo v1 (licencia/fuente)");
    expect(byId.consent.detail).toContain("Voz real v1");
    expect(byId.critical_defects.passed).toBe(false);
    expect(byId.planned_duration.passed).toBe(false);
  });

  it("un episodio sin escenas no pasa", () => {
    const report = buildExportChecklist({
      scenes: [],
      assets: [],
      targetDurationSec: null,
      openCriticalDefects: 0,
    });
    expect(report.checks[0]).toMatchObject({ passed: false, detail: "el episodio no tiene escenas" });
  });

  it("licenseGaps lista campos vacíos", () => {
    expect(licenseGaps(null)).toEqual(["origen", "licencia", "fuente"]);
    expect(licenseGaps(completeLicense)).toEqual([]);
  });
});
