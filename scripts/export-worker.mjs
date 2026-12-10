import { registerHooks } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Resolve the same @/ imports as Next.js in this standalone Node process.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const modulePath = specifier.slice(2);
      const file = new URL(`../${modulePath}.ts`, import.meta.url);
      const resolved = existsSync(file) ? file : new URL(`../${modulePath}/index.ts`, import.meta.url);
      return nextResolve(resolved.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { processNextExport, purgeExportOrphans } = await import("../lib/export/worker.ts");
const { ffmpegPath, ffprobePath } = await import("../lib/media/ffmpeg.ts");
const { createWorkerSupabaseClient } = await import("../lib/supabase/worker-client.ts");
const timeoutMs = Number(process.env.EXPORT_ATTEMPT_TIMEOUT_MS ?? 1_800_000);
if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 7_200_000) {
  throw new Error("EXPORT_ATTEMPT_TIMEOUT_MS debe estar entre 1000 y 7200000.");
}
createWorkerSupabaseClient();
try {
  for (const binary of [ffmpegPath(), ffprobePath()]) {
    execFileSync(binary, ["-version"], { stdio: "ignore", timeout: 10_000, windowsHide: true });
  }
} catch {
  throw new Error("El worker requiere FFmpeg y ffprobe ejecutables.");
}
const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());
const tempBase = process.env.EXPORT_TEMP_DIR || tmpdir();
await mkdir(tempBase, { recursive: true });
const tempRoot = await mkdtemp(join(tempBase, "aas-export-worker-"));
let nextCleanup = 0;

try {
  while (!stop.signal.aborted) {
    try {
      if (Date.now() >= nextCleanup) {
        nextCleanup = Date.now() + 3_600_000;
        await purgeExportOrphans().catch(() => console.warn(JSON.stringify({ event: "export_orphan_cleanup_failed" })));
      }
      if (stop.signal.aborted) break;
      if (await processNextExport({ timeoutMs, tempRoot, signal: stop.signal })) continue;
    } catch {
      console.error(JSON.stringify({ event: "export_queue_unavailable" }));
    }
    await sleep(2500, undefined, { signal: stop.signal }).catch(() => {});
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
