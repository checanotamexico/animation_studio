import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

const { NEXT_PUBLIC_SUPABASE_URL: apiUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey, E1_APP_URL: appUrl, E1_CHROMIUM_PATH: executablePath } = process.env;

test.use({ launchOptions: executablePath ? { executablePath } : {} });
test.setTimeout(300_000);

function checked({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

test("Dirección registra la aprobación y la descarga solo aparece al aprobar el master", async ({ page }) => {
  for (const url of [apiUrl, appUrl]) {
    if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
      throw new Error("La prueba requiere Supabase y Next.js locales.");
    }
  }
  if (!anonKey || !serviceKey) throw new Error("Faltan las claves de Supabase local.");

  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const director = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const runId = randomUUID();
  const email = `director-${runId}@example.com`;
  const password = randomUUID();
  const { user } = checked(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
  checked(await director.auth.signInWithPassword({ email, password }));
  const created = checked(await director.rpc("create_workspace_with_admin", {
    p_name: "Sprint E1 " + runId, p_plan: "free", p_settings: {},
  }));
  const workspace = Array.isArray(created) ? created[0] : created;
  const project = checked(await director.from("projects").insert({
    workspace_id: workspace.id, title: "Proyecto E1", format: "2D", style: "Prueba",
  }).select().single());
  const episode = checked(await director.from("episodes").insert({
    project_id: project.id, title: "Episodio E1", number: 1,
  }).select().single());
  const scene = checked(await director.from("scenes").insert({
    episode_id: episode.id, order_index: 1, description: "Escena E1",
  }).select().single());

  const membership = checked(await director.from("workspace_members").update({ role: "CREATIVE_DIRECTOR" })
    .eq("workspace_id", workspace.id).eq("user_id", user.id).select("role").single());
  expect(membership.role).toBe("CREATIVE_DIRECTOR");

  const { session } = checked(await director.auth.getSession());
  const browserCookies = new Map();
  const sessionClient = createServerClient(apiUrl, anonKey, {
    cookies: {
      getAll: () => [...browserCookies.values()],
      setAll: (cookies) => {
        for (const { name, value } of cookies) browserCookies.set(name, { name, value, url: appUrl });
      },
    },
  });
  checked(await sessionClient.auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  }));
  await page.context().addCookies([...browserCookies.values()]);

  const reviewUrl = new URL("/dashboard/projects/" + project.id + "/review/scenes/" + scene.id, appUrl);
  const reviewPage = await page.goto(reviewUrl.href, { waitUntil: "domcontentloaded" });
  expect(reviewPage?.ok()).toBeTruthy();
  await expect(async () => {
    await page.getByRole("button", { name: "Comentar", exact: true }).click();
    await expect(page.getByText("Comentario / Detalle del defecto *", { exact: true }))
      .toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await page.locator("#review-comments").fill("Conforme a revisión de Dirección.");
  await page.getByRole("button", { name: "Confirmar Aprobación de Escena" }).click();
  await expect(page.getByText(/Escena #1 APROBADA/)).toBeVisible({ timeout: 120_000 });
  const review = checked(await director.from("reviews").select("reviewer_id, comments")
    .eq("target_id", scene.id).eq("decision", "APPROVED").single());
  expect(review).toEqual({ reviewer_id: user.id, comments: "Conforme a revisión de Dirección." });

  checked(await director.from("episodes").update({ status: "APPROVED" }).eq("id", episode.id));
  const master = `${workspace.id}/exports/${episode.id}/master.svg`;
  const bundle = `${workspace.id}/exports/${episode.id}/bundle.json`;
  checked(await director.storage.from("studio-assets").upload(master, "<svg xmlns='http://www.w3.org/2000/svg'/>",
    { contentType: "image/svg+xml", upsert: false }));
  checked(await director.storage.from("studio-assets").upload(bundle, "{}", { contentType: "application/json", upsert: false }));
  const exportId = checked(await director.rpc("stage_episode_export", {
    p_project_id: project.id, p_episode_id: episode.id, p_version: 1,
    p_preset: "MASTER_1080P_MP4", p_format: "MP4", p_resolution: "1080p",
    p_destination: "INTERNAL_MASTER", p_master_uri: master, p_bundle_uri: bundle,
    p_duration: 0, p_metadata: {},
  }));

  await page.goto(new URL(`/dashboard/projects/${project.id}/export`, appUrl).href);
  const approve = page.getByRole("button", { name: "Aprobar Master" });
  const download = page.getByRole("link", { name: "JSON", exact: true });
  await expect(approve).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("VALIDATING", { exact: true })).toBeVisible();
  await expect(download).toHaveCount(0);
  const prematureSignature = await director.storage.from("studio-assets").createSignedUrl(bundle, 60);
  expect(prematureSignature.error).toBeTruthy();
  await expect(page.getByRole("link", { name: "Master", exact: true })).toHaveCount(0);
  await expect(async () => {
    await page.getByRole("button", { name: "Ver Manifiesto" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  await approve.click();
  await expect(download).toBeVisible({ timeout: 120_000 });
  const response = await page.request.get(await download.getAttribute("href"));
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toEqual({});
  const approved = checked(await director.from("exports").select("status, approved_by").eq("id", exportId).single());
  expect(approved).toEqual({ status: "APPROVED", approved_by: user.id });
});

