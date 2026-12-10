import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const { E3_APP_URL: appUrl, INTERNAL_WORKER_TOKEN: token,
  NEXT_PUBLIC_SUPABASE_URL: apiUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey, E1_CHROMIUM_PATH: executablePath } = process.env;

test.use({ launchOptions: executablePath ? { executablePath } : {} });
test.setTimeout(360_000);

function checked({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

test("Los intentos por timeout y 429 se recuperan con el navegador cerrado", async ({ page }) => {
  for (const url of [apiUrl, appUrl]) {
    if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
      throw new Error("La prueba requiere Supabase y Next.js locales.");
    }
  }
  if (!anonKey || !serviceKey || !token) throw new Error("Configura las claves locales y el token del worker.");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(apiUrl, serviceKey, options);
  const producer = createClient(apiUrl, anonKey, options);
  const email = "producer-" + randomUUID() + "@example.com";
  const password = randomUUID();
  const { user } = checked(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  const { session } = checked(await producer.auth.signInWithPassword({ email, password }));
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
  const cookies = new Map();
  const sessionClient = createServerClient(apiUrl, anonKey, { cookies: {
    getAll: () => [...cookies.values()],
    setAll: (items) => {
      for (const { name, value } of items) cookies.set(name, { name, value, url: appUrl });
    },
  } });
  checked(await sessionClient.auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  }));
  await page.context().addCookies([...cookies.values()]);
  const monitor = await page.goto(new URL("/dashboard/projects/" + project.id + "/production", appUrl).href,
    { waitUntil: "domcontentloaded" });
  expect(monitor?.ok()).toBeTruthy();

  const markers = ["[SIMULATE_TIMEOUT]", "[SIMULATE_429]"];
  const ids = await Promise.all(scenes.map(async (scene, index) => checked(await admin.rpc("enqueue_generation", {
    p_actor: user.id, p_scene: scene.id, p_type: "TEXT_SCRIPT", p_provider: "mock-studio",
    p_model: "mock-studio-v1", p_prompt: "Guion de prueba " + markers[index],
    p_parameters: {}, p_estimate: 0.004, p_key: randomUUID(),
  }))));
  const endpoint = new URL("/api/tasks/process", appUrl);
  const runSchedule = async () => {
    const response = await fetch(endpoint, { headers: { Authorization: "Bearer " + token } });
    expect(response.ok).toBeTruthy();
    return response.json();
  };
  expect((await fetch(endpoint)).status).toBe(401);
  const firstTick = runSchedule();
  await expect.poll(async () => checked(await producer.from("generation_tasks")
    .select("status").in("id", ids)).some((task) => task.status === "RUNNING"),
  { timeout: 30_000, intervals: [100, 200, 400] }).toBe(true);
  await page.context().close();
  await firstTick;

  const attempts = checked(await producer.from("generation_tasks")
    .select("status, error_code").in("id", ids));
  expect(attempts.map((task) => task.error_code).sort()).toEqual(["HTTP_429", "TIMEOUT"]);
  expect(attempts.every((task) => task.status === "FAILED")).toBe(true);

  await expect.poll(async () => {
    await runSchedule();
    const children = checked(await producer.from("generation_tasks").select("status, attempt_number")
      .in("parent_task_id", ids));
    return children.filter((task) => task.status === "COMPLETED" && task.attempt_number === 2).length;
  }, { timeout: 100_000, intervals: [10_000] }).toBe(2);
  const notices = checked(await producer.from("notifications").select("type").eq("type", "TASK_COMPLETED"));
  expect(notices).toHaveLength(2);
});

