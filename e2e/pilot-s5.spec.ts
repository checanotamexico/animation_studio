// S5 (E5): reporte del piloto, búsqueda, auditoría, operación y accesibilidad.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { SEED_USERS, loginAs, requiresSupabase } from "./helpers";

const PILOT_EPISODE = "30000000-0000-4000-a000-000000000001";
const PILOT_PROJECT = "20000000-0000-4000-a000-000000000001";

/** Sin violaciones serias o críticas de WCAG 2.1 A/AA en la pantalla actual. */
async function expectNoSeriousA11yViolations(page: Page, screen: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const summary = serious.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("\n  ")}`,
  );
  expect(summary, `Violaciones de accesibilidad en ${screen}`).toEqual([]);
}

test.describe("accesibilidad sin sesión", () => {
  test("la pantalla de login no tiene violaciones serias", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Correo electrónico")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "/login");
  });

  test("la ruta de retención exige el token interno", async ({ request }) => {
    const response = await request.post("/api/ops/retention");
    expect(response.status()).toBe(401);
  });
});

test.describe("@supabase S5 · piloto, búsqueda y auditoría", () => {
  test.skip(requiresSupabase, "Requiere Supabase local (E2E_SUPABASE=1).");

  test("dirección creativa captura M2/M9 y descarga el CSV del piloto", async ({ page }) => {
    await loginAs(page, SEED_USERS.director);
    await page.goto(`/dashboard/pilot?episode=${PILOT_EPISODE}`);
    await expect(page.getByRole("heading", { name: "Reporte del piloto" })).toBeVisible();
    await expect(page.getByText("Decisión del piloto")).toBeVisible();

    await page.getByLabel("Horas-persona (M2)").fill("14.5");
    await page.getByLabel("Calificación del panel, 1 a 5 (M9)").fill("4.2");
    await page.getByLabel("Notas del panel").fill("Panel interno E2E");
    await page.getByRole("button", { name: "Guardar datos" }).click();
    await expect(page.getByText("Datos guardados.")).toBeVisible();

    const csv = await page.request.get("/api/reports/pilot?type=episodes");
    expect(csv.ok()).toBeTruthy();
    expect(csv.headers()["content-type"]).toContain("text/csv");
    const body = await csv.text();
    expect(body).toContain("m1_costo_ia_usd");
    expect(body).toContain("Episodio piloto");
    expect(body).toContain("14.50");

    const scenes = await page.request.get(`/api/reports/pilot?type=scenes&episode=${PILOT_EPISODE}`);
    expect(scenes.ok()).toBeTruthy();
    expect((await scenes.text()).split("\r\n").filter(Boolean).length).toBeGreaterThanOrEqual(4);

    await page.goto("/dashboard/admin/audit?action=pilot_inputs_updated");
    await expect(page.getByRole("heading", { name: "Auditoría" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "pilot_inputs_updated" }).first()).toBeVisible();
    const auditCsv = await page.request.get("/api/reports/audit?action=pilot_inputs_updated");
    expect(auditCsv.ok()).toBeTruthy();
    expect(await auditCsv.text()).toContain("pilot_inputs_updated");
  });

  test("la búsqueda global encuentra proyecto y escenas del workspace", async ({ page }) => {
    await loginAs(page, SEED_USERS.guionista);
    await page.getByLabel("Buscar en el workspace").fill("noticiero");
    await page.getByLabel("Buscar en el workspace").press("Enter");
    await expect(page).toHaveURL(/\/dashboard\/search\?q=noticiero/);
    const results = page.getByRole("list", { name: "Resultados" });
    await expect(results.getByText("El Michinoticiero").first()).toBeVisible();
    await expect(results.getByText(/^Escena \d+ · Episodio 1$/).first()).toBeVisible();
  });

  test("otro workspace no encuentra datos ajenos", async ({ page }) => {
    await loginAs(page, SEED_USERS.externo);
    await page.goto("/dashboard/search?q=noticiero");
    await expect(page.getByText("Sin resultados para «noticiero».")).toBeVisible();
  });

  test("los permisos de auditoría y exportación de datos se respetan", async ({ page }) => {
    await loginAs(page, SEED_USERS.qa);
    await page.goto("/dashboard/admin/audit");
    await expect(page.getByText(/Solo producción o dirección creativa/)).toBeVisible();
    expect((await page.request.get("/api/reports/audit")).status()).toBe(403);
    expect((await page.request.get("/api/admin/workspace-export")).status()).toBe(403);
  });

  test("producción descarga la exportación JSON del workspace", async ({ page }) => {
    await loginAs(page, SEED_USERS.productor);
    const response = await page.request.get("/api/admin/workspace-export");
    expect(response.ok()).toBeTruthy();
    const payload = await response.json();
    expect(payload.format).toBe("michiestudio-workspace-export");
    expect(payload.projects.map((p: { id: string }) => p.id)).toContain(PILOT_PROJECT);
    expect(payload.storage_manifest.bucket).toBe("studio-assets");
    expect(JSON.stringify(payload.members)).not.toContain("@studio.test");
  });

  test("las pantallas principales no tienen violaciones serias de accesibilidad", async ({ page }) => {
    test.setTimeout(120_000);
    await loginAs(page, SEED_USERS.productor);
    const screens = [
      "/dashboard",
      "/dashboard/projects",
      `/dashboard/projects/${PILOT_PROJECT}/episodes`,
      `/dashboard/projects/${PILOT_PROJECT}/episodes/${PILOT_EPISODE}`,
      `/dashboard/projects/${PILOT_PROJECT}/assets`,
      `/dashboard/projects/${PILOT_PROJECT}/production`,
      `/dashboard/projects/${PILOT_PROJECT}/review`,
      `/dashboard/projects/${PILOT_PROJECT}/export`,
      "/dashboard/pilot",
      "/dashboard/search?q=noticiero",
      "/dashboard/admin/audit",
      "/dashboard/admin/members",
    ];
    const failures: string[] = [];
    for (const screen of screens) {
      await page.goto(screen, { waitUntil: "networkidle" });
      try {
        await expectNoSeriousA11yViolations(page, screen);
      } catch (error) {
        failures.push(String((error as Error).message).slice(0, 4000));
      }
    }
    expect(failures, failures.join("\n\n")).toEqual([]);
  });
});
