import { expect, test } from "@playwright/test";
import { loginAs, requiresSupabase, SEED_PASSWORD, SEED_USERS } from "./helpers";

/**
 * S2 · WP-2.1 (FR-001, FR-002, US-09): el admin invita a una persona como QA,
 * ella acepta con el enlace y solo ve las acciones de su rol.
 */
test.describe("@supabase administración de miembros", () => {
  test.skip(requiresSupabase, "Requiere Supabase local con seed (E2E_SUPABASE=1).");

  test("invitar a un QA, aceptar y ver solo las acciones de QA", async ({ browser }) => {
    const inviteeEmail = `qa-${Date.now()}@studio.test`;

    // 1. El productor (PRODUCER_ADMIN) crea la invitación.
    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await loginAs(admin, SEED_USERS.productor);
    await expect(admin.getByRole("link", { name: "Miembros" })).toBeVisible();
    await admin.goto("/dashboard/admin/members");
    await admin.getByLabel("Correo de la persona invitada").fill(inviteeEmail);
    await admin.getByLabel("Rol", { exact: true }).selectOption("QA_REVIEWER");
    await admin.getByRole("button", { name: "Crear invitación" }).click();
    const linkField = admin.getByLabel("Enlace de invitación");
    await expect(linkField).toBeVisible();
    const inviteUrl = await linkField.inputValue();
    expect(inviteUrl).toMatch(/\/invite\/[0-9a-f]{64}$/);
    const invitePath = new URL(inviteUrl).pathname;

    // 2. La persona invitada abre el enlace, se registra y acepta.
    const inviteeContext = await browser.newContext();
    const invitee = await inviteeContext.newPage();
    await invitee.goto(invitePath);
    await expect(invitee).toHaveURL(/\/login\?/);
    await invitee.getByRole("button", { name: "Crear cuenta" }).click();
    await invitee.getByLabel("Correo electrónico").fill(inviteeEmail);
    await invitee.getByLabel("Contraseña").fill(SEED_PASSWORD);
    await invitee.getByRole("button", { name: /Registrarme/i }).click();
    await expect(invitee).toHaveURL(new RegExp(`${invitePath}$`));
    await invitee.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect(invitee).toHaveURL(/\/dashboard/);

    // 3. Como QA ve el proyecto piloto, pero no la administración ni la
    //    creación de proyectos.
    await invitee.goto("/dashboard/projects");
    await expect(invitee.getByText("El Michinoticiero").first()).toBeVisible();
    await expect(invitee.getByRole("link", { name: "Miembros" })).toHaveCount(0);
    await expect(
      invitee.getByRole("button", { name: /Crear Proyecto/i }),
    ).toBeDisabled();
    await invitee.goto("/dashboard/admin/members");
    await expect(
      invitee.getByText("puede administrar los miembros del workspace"),
    ).toBeVisible();

    // 4. El admin la ve como miembro activa con rol QA.
    await admin.reload();
    const row = admin.getByTestId(`member-${inviteeEmail}`);
    await expect(row).toBeVisible();
    await expect(row.getByRole("combobox")).toHaveValue("QA_REVIEWER");

    await adminContext.close();
    await inviteeContext.close();
  });
});
