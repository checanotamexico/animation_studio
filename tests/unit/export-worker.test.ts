import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExportPipelineError, runExportPipeline } from "@/lib/export/pipeline";
import { processNextExport } from "@/lib/export/worker";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/worker-client", () => ({
  createWorkerSupabaseClient: () => ({ rpc }),
}));

const row = { id: "export-1", attempt: 1, lease_token: "lease-1" };
const options = { timeoutMs: 1000, tempRoot: ".", signal: new AbortController().signal };

describe("export worker", () => {
  beforeEach(() => {
    rpc.mockReset().mockImplementation(async (name) => ({
      data: name === "claim_export" ? [row] : true,
      error: null,
    }));
  });

  it("publishes once the request has disconnected and the work exceeds its request budget", async () => {
    let enqueued = false;
    rpc.mockImplementation(async (name) => ({
      data: name === "claim_export" ? (enqueued ? [row] : []) : true,
      error: null,
    }));
    const server = createServer((_request, response) => {
      enqueued = true;
      response.end(JSON.stringify({ exportId: row.id }));
    });
    server.requestTimeout = 20;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test address");
      const response = await fetch(`http://127.0.0.1:${address.port}`, { headers: { Connection: "close" } });
      expect(await response.json()).toEqual({ exportId: row.id });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(rpc).not.toHaveBeenCalled();
    const update = { metadata: { files: { master: "example" } } };
    const render = vi.fn<typeof runExportPipeline>(async (_client, _row, { progress }) => {
      await progress("assembling", 20);
      await delay(80);
      await progress("uploading", 90);
      return { update };
    });
    expect(await processNextExport({ ...options, render })).toBe(true);
    expect(rpc.mock.calls.filter(([, args]) => args?.p_stage === "completed")).toEqual([
      ["advance_export", expect.objectContaining({ p_id: row.id, p_progress: 100, p_result: update })],
    ]);
  });

  it("aborts the render and schedules a retry when the attempt times out", async () => {
    const render: typeof runExportPipeline = async (_client, _row, { signal }) => {
      await delay(2000, undefined, { signal });
      return { update: {} };
    };
    await processNextExport({ ...options, timeoutMs: 20, render });
    expect(rpc).toHaveBeenLastCalledWith("advance_export", expect.objectContaining({
      p_stage: "retry_wait",
      p_error: "La exportación superó el tiempo máximo de un intento.",
    }));
  });

  it("records permanent errors without a retry", async () => {
    const render: typeof runExportPipeline = async () => {
      throw new ExportPipelineError("El archivo de origen no pertenece al espacio de trabajo.");
    };
    await processNextExport({ ...options, render });
    expect(rpc).toHaveBeenLastCalledWith("advance_export", expect.objectContaining({
      p_stage: "failed",
      p_error: "El archivo de origen no pertenece al espacio de trabajo.",
    }));
  });
});
