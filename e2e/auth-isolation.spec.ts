import { expect, test } from "@playwright/test";
import { loginAs, requiresSupabase, SEED_USERS } from "./helpers";

test.describe("@supabase sesión y aislamiento (FR-001, NFR-003)", () => {
  test.skip(requiresSupabase, "Requiere Supabase local con seed (E2E_SUPABASE=1).");

  test("el productor entra y ve el proyecto piloto", async ({ page }) => {
    await loginAs(page, SEED_USERS.productor);
    await page.goto("/dashboard/projects");
    await expect(page.getByRole("heading", { name: "Proyectos", exact: true })).toBeVisible();
    await expect(page.getByText("El Michinoticiero").first()).toBeVisible();
  });

  test("QA ve el proyecto piloto en modo lectura de su workspace", async ({ page }) => {
    await loginAs(page, SEED_USERS.qa);
    await page.goto("/dashboard/projects");
    await expect(page.getByText("El Michinoticiero").first()).toBeVisible();
  });

  test("un usuario de otro workspace no ve el proyecto piloto", async ({ page }) => {
    await loginAs(page, SEED_USERS.externo);
    await page.goto("/dashboard/projects");
    await expect(page.getByRole("heading", { name: "Proyectos", exact: true })).toBeVisible();
    await expect(page.getByText("El Michinoticiero")).toHaveCount(0);
  });
});
