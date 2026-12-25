import { defineConfig, devices } from "@playwright/test";

/* The demo's own dev server. `E2E_WEB_PORT` picks another port (and its own build folder) when a dev server with the real
   API already runs on 3100: without it the tests would reuse that one and act on its data. */
const OTHER = process.env.E2E_WEB_PORT;
const PORT = Number(OTHER ?? 3100);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `pnpm dev --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    ...(OTHER ? { env: { NEXT_DIST_DIR: ".next-e2e-mock", NEXT_PUBLIC_API_MODE: "mock", NEXT_PUBLIC_API_REAL_AREAS: "", API_PROXY_URL: "" } } : {}),
  },
});
