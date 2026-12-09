import { defineConfig, devices } from "@playwright/test";

/**
 * E2E del flujo del piloto (S0: smoke; S5: AC-01..AC-10).
 *
 * - Las pruebas marcadas con `@supabase` requieren el stack local de Supabase
 *   (`supabase start` + `supabase db reset` con supabase/seed.sql) y la variable
 *   `E2E_SUPABASE=1`. En CI siempre se ejecutan.
 * - Por defecto levanta `next start` (requiere `npm run build` previo). Usa
 *   `E2E_WEB_COMMAND="npm run dev"` para desarrollo local.
 */
const PORT = Number(process.env.E2E_PORT ?? 3000);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: process.env.E2E_WEB_COMMAND ?? `npm run start -- -p ${PORT}`,
        url: `${baseURL}/login`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
