import { describe, expect, it } from "vitest";
import {
  formatDuration,
  isAudioFormat,
  isImageFormat,
  parseCreativeBrief,
  parseLicenseInfo,
  sanitizeFilename,
} from "@/lib/domain/metadata";

describe("sanitizeFilename", () => {
  it("elimina acentos, espacios y caracteres peligrosos", () => {
    expect(sanitizeFilename("Señal de ñandú (v2).PNG")).toBe("Senal-de-nandu-v2-.PNG");
    expect(sanitizeFilename("../../etc/passwd")).toBe("..-..-etc-passwd");
  });

  it("devuelve un nombre por defecto si queda vacío", () => {
    expect(sanitizeFilename("###")).toBe("asset-file");
  });
});

describe("formatDuration", () => {
  it.each([
    [null, "—"],
    [0, "—"],
    [45, "45s"],
    [75, "1m 15s"],
    [605, "10m 05s"],
  ])("formatDuration(%s) = %s", (input, expected) => {
    expect(formatDuration(input)).toBe(expected);
  });
});

describe("detección de formatos", () => {
  it("reconoce imágenes y audio por mime o extensión", () => {
    expect(isImageFormat("image/png")).toBe(true);
    expect(isImageFormat("jpg")).toBe(true);
    expect(isAudioFormat("audio/wav")).toBe(true);
    expect(isAudioFormat("video/mp4")).toBe(false);
  });
});

describe("parseo de JSON de dominio", () => {
  it("tolera valores nulos o mal formados en el brief", () => {
    expect(parseCreativeBrief(null)).toEqual({
      objective: "",
      audience: "",
      tone: "",
      constraints: "",
    });
    expect(parseCreativeBrief(["no", "es", "objeto"]).objective).toBe("");
  });

  it("normaliza la información de licencia (FR-013)", () => {
    const info = parseLicenseInfo({
      origin: "ORIGINAL_STUDIO",
      license_type: "Propia",
      source_attribution: "Equipo",
      consent_confirmed: true,
    });
    expect(info.consent_confirmed).toBe(true);
    expect(info.consent_notes).toBeUndefined();
  });
});
