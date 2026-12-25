import { defineConfig, devices } from "@playwright/test";

/* E2E against the real API (B3+, testing.md §4): the API runs on a fresh test database seeded with the demo
   (apps/api/src/testing/e2e-server.ts, needs `docker compose -f infra/docker-compose.test.yml up -d`), and the web
   app switches the areas built so far to it. Areas not built yet stay on the mock. One worker: the tests share the
   database, and each one leaves it as it found it (or uses its own new rows). */
const WEB = 3200;
const API = 4100;
const baseURL = `http://localhost:${WEB}`;
export const REAL_AREAS = "auth,session,members,workspace,clients,products,settings,notifications,audit,regions,plans,onboarding,media,clock,posts,campaigns,research,automation,video,accounts,publishing,telegram,analytics,ai,browser,trends,comments,billing,system,admin";

export default defineConfig({
  testDir: "./e2e-real",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /smoke/ },
  ],
  webServer: [
    {
      command: "pnpm --filter @contentbee/api e2e:server",
      url: `http://127.0.0.1:${API}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { E2E_API_PORT: String(API), E2E_APP_ORIGIN: baseURL, NODE_ENV: "test" },
    },
    {
      command: `pnpm dev --port ${WEB}`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { NEXT_DIST_DIR: ".next-e2e-real", API_PROXY_URL: `http://127.0.0.1:${API}`, NEXT_PUBLIC_API_URL: "", NEXT_PUBLIC_API_REAL_AREAS: REAL_AREAS, NEXT_PUBLIC_API_MODE: "mock" },
    },
  ],
});
