import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request as forward } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

// Run against the disposable seeded Supabase stack in CI.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = process.env.EXPORT_TEST_DB_CONTAINER;
assert(url && new URL(url).hostname === "127.0.0.1" && secret && db, "Se requiere un stack local efímero.");

const workspace = "10000000-0000-4000-a000-000000000001";
const project = "20000000-0000-4000-a000-000000000001";
const actor = "00000000-0000-4000-a000-000000000006";
const episode = randomUUID();
const root = await mkdtemp(join(tmpdir(), "durable-export-test-"));
const sourcePath = `${workspace}/exports/${episode}/externo/fixture.wav`;
const client = createClient(url, secret);
const bucket = client.storage.from("studio-assets");
const budgetMs = 5000;
const workers = [];
let published = [];
let delayed = false;
const proxy = createServer(async (incoming, outgoing) => {
  const target = new URL(url);
  // A slow source download keeps the real render alive past the request budget.
  if (!delayed && incoming.method === "GET" && incoming.url.startsWith("/storage/v1/object/sign/")) {
    delayed = true;
    await sleep(budgetMs + 1000);
  }
  const upstream = forward(target, {
    path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: target.host },
  }, (response) => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  upstream.on("error", () => {
    outgoing.writeHead(502);
    outgoing.end();
  });
  incoming.pipe(upstream);
});

function sql(input) {
  execFileSync("docker", ["exec", "-i", db, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], { input });
}

try {
  sql(`
    begin;
    alter table public.episodes disable trigger trg_enforce_episode_lifecycle;
    insert into public.episodes (id, project_id, number, title, status)
      values ('${episode}', '${project}', 9999, 'Prueba durable', 'APPROVED');
    alter table public.episodes enable trigger trg_enforce_episode_lifecycle;
    commit;
  `);

  const audio = join(root, "voice.wav");
  execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=700:sample_rate=48000",
    "-t", "2", "-ac", "2", audio]);
  const { error: uploadError } = await bucket.upload(sourcePath, await readFile(audio), { contentType: "audio/wav" });
  assert.ifError(uploadError);

  const request = createClient(url, secret, {
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(budgetMs) }) },
  });
  const input = {
    workspace_id: workspace, project_id: project, episode_id: episode, created_by: actor,
    preset: "MASTER_16_9", format: "MP4", resolution: "1920x1080", source: "IN_APP",
    destination: "YOUTUBE", duration_sec: 2,
    metadata: {
      bundle: { export: {} },
      plan: {
        checklist: { passed: true, checks: [] },
        target_duration_sec: 2,
        segments: [
          { orderIndex: 1, durationSec: 1, dialogue: "Primera escena", audio: { uri: sourcePath, contentType: "audio/wav" } },
          { orderIndex: 2, durationSec: 1, dialogue: "Segunda escena", audio: { uri: sourcePath, contentType: "audio/wav" } },
        ],
      },
    },
  };
  const key = randomUUID();
  const responses = await Promise.all([1, 2].map(() => request.rpc("enqueue_export", { p_data: input, p_key: key })));
  for (const response of responses) assert.ifError(response.error);
  const { id } = responses[0].data[0];
  assert.equal(responses[1].data[0].id, id);
  assert.equal(responses[0].data[0].status, "PENDING");

  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const workerUrl = `http://127.0.0.1:${proxy.address().port}`;
  const renderStarted = Date.now();
  for (let i = 0; i < 2; i++) {
    const child = spawn(process.execPath, ["--experimental-transform-types", "scripts/export-worker.mjs"], {
      stdio: "inherit",
      env: {
        ...process.env, NEXT_PUBLIC_SUPABASE_URL: workerUrl,
        EXPORT_TEMP_DIR: root, EXPORT_ATTEMPT_TIMEOUT_MS: "180000",
      },
    });
    workers.push({ child, done: once(child, "exit") });
  }
  const deadline = Date.now() + 200_000;
  while (Date.now() < deadline) {
    const { data: row, error } = await client.from("exports").select("*").eq("id", id).single();
    assert.ifError(error);
    assert.notEqual(row.status, "FAILED", row.failure_reason);
    if (row.status === "VALIDATING") {
      published = Object.values(row.metadata.files);
      assert.equal(row.stage, "completed");
      assert.equal(row.attempt, 1);
      assert.equal(row.progress, 100);
      assert.equal(published.length, 7);
      assert(delayed);
      assert(Date.now() - renderStarted > budgetMs);
      for (const path of published) {
        const artifact = await bucket.info(path);
        assert.ifError(artifact.error);
        assert(artifact.data.size > 0);
      }
      break;
    }
    await sleep(500);
  }
  assert.equal(published.length, 7, "El render debe terminar tras cerrar la solicitud de encolado.");
} finally {
  for (const { child } of workers) child.kill("SIGTERM");
  await Promise.all(workers.map(({ done }) => done));
  if (proxy.listening) await new Promise((resolve) => proxy.close(resolve));
  await bucket.remove([sourcePath, ...published]);
  sql(`delete from public.episodes where id = '${episode}';`);
  await rm(root, { recursive: true, force: true });
}
