import { expect, test } from "@playwright/test";

test.describe("smoke sin sesión", () => {
  test("la página de login muestra el formulario", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Correo electrónico")).toBeVisible();
    await expect(page.getByLabel("Contraseña")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Entrar a Michiestudio/i }),
    ).toBeVisible();
  });

  test("las rutas protegidas redirigen al login", async ({ page }) => {
    await page.goto("/dashboard/projects");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fprojects/);
  });
});
