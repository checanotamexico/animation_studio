import { expect, type Page } from "@playwright/test";

/** Contraseña común de los usuarios de supabase/seed.sql (solo local/CI). */
export const SEED_PASSWORD = "Studio-Demo-2026!";

export const SEED_USERS = {
  productor: "productor@studio.test",
  director: "director@studio.test",
  guionista: "guionista@studio.test",
  disenador: "disenador@studio.test",
  animador: "animador@studio.test",
  editor: "editor@studio.test",
  qa: "qa@studio.test",
  externo: "externo@otro-estudio.test",
} as const;

export const requiresSupabase = process.env.E2E_SUPABASE !== "1";

export async function loginAs(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(SEED_PASSWORD);
  await page.getByRole("button", { name: /Entrar a Michiestudio/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
