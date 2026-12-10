// E3 (S3): los intentos que fallan por timeout o 429 se recuperan aunque el
// navegador se cierre; el worker corre por el endpoint del cron.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { checked, localStack, signedInContext } from "./stack";

test.setTimeout(360_000);

test("@supabase Los intentos por timeout y 429 se recuperan con el navegador cerrado", async ({ page, baseURL }) => {
  const stack = localStack();
  const token = process.env.INTERNAL_WORKER_TOKEN;
  test.skip(!stack || !token, "Requiere Supabase local, SUPABASE_SERVICE_ROLE_KEY e INTERNAL_WORKER_TOKEN.");
  if (!stack || !token || !baseURL) return;
  const { admin, anon: producer } = stack;

  const email = `producer-${randomUUID()}@example.com`;
  const password = randomUUID();
  const { user } = checked(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  checked(await producer.auth.signInWithPassword({ email, password }));
  const created = checked(await producer.rpc("create_workspace_with_admin", { p_name: "Sprint E3", p_plan: "free", p_settings: {} }));
  const workspace = Array.isArray(created) ? created[0] : created;
  const project = checked(await producer.from("projects").insert({
    workspace_id: workspace.id, title: "Serie E3", format: "2D", style: "Prueba", budget_usd: 1,
  }).select().single());
  const episode = checked(await producer.from("episodes").insert({
    project_id: project.id, title: "Piloto E3", number: 1, budget_usd: 0.5,
  }).select().single());
  const scenes = checked(await producer.from("scenes").insert([1, 2].map((order_index) => ({
    episode_id: episode.id, order_index, description: "Escena de resiliencia", created_by: user.id,
  }))).select("id"));
  checked(await producer.rpc("approve_scene_plan", { p_episode_id: episode.id }));

  await signedInContext(page, producer, baseURL);
  const monitor = await page.goto(`/dashboard/projects/${project.id}/production`, { waitUntil: "domcontentloaded" });
  expect(monitor?.ok()).toBeTruthy();

  const markers = ["[SIMULATE_TIMEOUT]", "[SIMULATE_429]"];
  const ids = await Promise.all(scenes.map(async (scene: { id: string }, index: number) =>
    checked(await admin.rpc("enqueue_generation", {
      p_actor: user.id, p_scene: scene.id, p_type: "TEXT_SCRIPT", p_provider: "mock-studio",
      p_model: "mock-studio-v1", p_prompt: "Guion de prueba " + markers[index],
      p_parameters: {}, p_estimate: 0.004, p_key: randomUUID(),
    }))));
  const endpoint = new URL("/api/tasks/process", baseURL);
  const runSchedule = async () => {
    const response = await fetch(endpoint, { headers: { Authorization: "Bearer " + token } });
    expect(response.ok).toBeTruthy();
    return response.json();
  };
  expect((await fetch(endpoint)).status).toBe(401);
  const firstTick = runSchedule();
  await expect.poll(async () => checked(await producer.from("generation_tasks").select("status").in("id", ids))
    .some((task: { status: string }) => task.status === "RUNNING"),
  { timeout: 30_000, intervals: [100, 200, 400] }).toBe(true);
  await page.context().close();
  await firstTick;

  const attempts = checked(await producer.from("generation_tasks").select("status, error_code").in("id", ids));
  expect(attempts.map((task: { error_code: string | null }) => task.error_code).sort()).toEqual(["HTTP_429", "TIMEOUT"]);
  expect(attempts.every((task: { status: string }) => task.status === "FAILED")).toBe(true);

  await expect.poll(async () => {
    await runSchedule();
    const children = checked(await producer.from("generation_tasks").select("status, attempt_number")
      .in("parent_task_id", ids));
    return children.filter((task: { status: string; attempt_number: number }) =>
      task.status === "COMPLETED" && task.attempt_number === 2).length;
  }, { timeout: 100_000, intervals: [10_000] }).toBe(2);
  const notices = checked(await producer.from("notifications").select("type").eq("type", "TASK_COMPLETED"));
  expect(notices).toHaveLength(2);
});
