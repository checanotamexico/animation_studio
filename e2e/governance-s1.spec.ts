// E1 (S1) integrada con S2/S4: la aprobación de escena se registra por la RPC de
// revisión y la descarga del master solo funciona cuando Dirección lo aprueba.
import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { checked, localStack, signedInContext } from "./stack";

test.setTimeout(300_000);

test("@supabase Dirección aprueba la escena y la descarga solo existe con el master aprobado", async ({ page, baseURL }) => {
  const stack = localStack();
  test.skip(!stack, "Requiere Supabase local, SUPABASE_SERVICE_ROLE_KEY y E2E_SUPABASE=1.");
  if (!stack || !baseURL) return;
  const { admin, anon: director } = stack;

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
  checked(await director.from("workspace_members").update({ role: "CREATIVE_DIRECTOR" })
    .eq("workspace_id", workspace.id).eq("user_id", user.id).select("role").single());

  await signedInContext(page, director, baseURL);
  const reviewPage = await page.goto(`/dashboard/projects/${project.id}/review/scenes/${scene.id}`,
    { waitUntil: "domcontentloaded" });
  expect(reviewPage?.ok()).toBeTruthy();
  await expect(async () => {
    await page.getByRole("button", { name: "Comentar", exact: true }).click();
    await expect(page.getByText("Comentario / Detalle del defecto *", { exact: true })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await page.locator("#review-comments").fill("Conforme a revisión de Dirección.");
  await page.getByRole("button", { name: "Confirmar Aprobación de Escena" }).click();
  await expect(page.getByText(/Escena #1 APROBADA/)).toBeVisible({ timeout: 120_000 });
  const review = checked(await director.from("reviews").select("reviewer_id, comments")
    .eq("target_id", scene.id).eq("decision", "APPROVED").single());
  expect(review).toEqual({ reviewer_id: user.id, comments: "Conforme a revisión de Dirección." });

  // Ciclo del episodio de S2: una etapa a la vez, con plan y guion aprobados.
  const advance = async (status: string) =>
    checked(await director.from("episodes").update({ status }).eq("id", episode.id).select("status").single());
  await advance("IN_PREP");
  checked(await director.rpc("review_scene_plan", { p_episode_id: episode.id, p_decision: "APPROVED", p_comments: "Plan listo" }));
  await advance("IN_PRODUCTION");
  const script = checked(await director.rpc("create_script_version", {
    p_episode_id: episode.id, p_title: "Guion E1", p_content: "INT. SET - DÍA",
  }));
  checked(await director.from("scripts").update({ status: "IN_REVIEW" }).eq("id", script.id).select("id").single());
  checked(await director.rpc("approve_script_version", { p_script_id: script.id, p_comments: null }));
  await advance("IN_REVIEW");
  await advance("APPROVED");

  // Exportación de S4: nace PENDING y queda en VALIDATING con la validación técnica.
  const base = `${workspace.id}/exports/${episode.id}/v1`;
  const master = `${base}/master-16x9.mp4`;
  const bytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
  checked(await director.storage.from("studio-assets").upload(master, bytes, { contentType: "video/mp4", upsert: false }));
  const exported = checked(await director.from("exports").insert({
    workspace_id: workspace.id, project_id: project.id, episode_id: episode.id, version_number: 1,
    preset: "MASTER_16_9", format: "MP4", resolution: "1920x1080", destination: "INTERNAL_MASTER",
    master_uri: master, duration_sec: 0, metadata: {},
  }).select("id").single());
  checked(await director.from("exports").update({ status: "PROCESSING" }).eq("id", exported.id).select("id").single());
  checked(await director.from("exports").update({
    status: "VALIDATING", validation: { passed: true },
    checksum_sha256: createHash("sha256").update(bytes).digest("hex"),
  }).eq("id", exported.id).select("id").single());

  const download = `/api/exports/${exported.id}/download?file=master`;
  const premature = await page.request.get(download, { maxRedirects: 0 });
  expect(premature.status()).toBe(409);

  checked(await director.rpc("approve_export", { p_export_id: exported.id, p_comments: "Aprobada" }));
  const approved = await page.request.get(download, { maxRedirects: 0 });
  expect(approved.status()).toBe(303);
  const approvedRow = checked(await director.from("exports").select("status, approved_by").eq("id", exported.id).single());
  expect(approvedRow).toEqual({ status: "APPROVED", approved_by: user.id });
  const audit = checked(await director.from("audit_logs").select("id")
    .eq("entity_id", exported.id).eq("action", "EXPORT_DOWNLOADED"));
  expect(audit).toHaveLength(1);
});
