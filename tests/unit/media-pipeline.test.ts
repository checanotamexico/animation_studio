import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  concatSegments,
  encodeMaster,
  encodeVertical,
  measureLoudness,
  probeMedia,
  renderSegment,
  runFfmpeg,
} from "@/lib/media/ffmpeg";
import { validateMedia } from "@/lib/media/validation";
import { MASTER_16_9, VERTICAL_9_16 } from "@/lib/export/presets";

function hasFfmpeg(): boolean {
  try {
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync(process.env.FFPROBE_PATH || "ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Ensamble real con FFmpeg (WP-4.3). Se omite donde no hay FFmpeg instalado.
describe.skipIf(!hasFfmpeg())("pipeline de master con FFmpeg", () => {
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

  it("ensambla, normaliza y valida master y vertical", async () => {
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
  }, 180_000);
});
