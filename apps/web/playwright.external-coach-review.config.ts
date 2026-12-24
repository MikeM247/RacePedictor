import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const root = process.cwd();
const web = path.join(root, "apps/web");
const port = 3315;
const baseURL = `http://127.0.0.1:${port}`;
const databaseUrl = "postgresql://fixture@127.0.0.1:38573/postgres";

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["external-coach-review.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 90_000 },
  reporter: "list",
  use: {
    baseURL,
    launchOptions: { executablePath: "/usr/bin/chromium" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    cwd: web,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
      AUTH_URL: baseURL,
      AUTH_SECRET: "synthetic-e2e-only",
      AUTH_GITHUB_ID: "",
      AUTH_GITHUB_SECRET: "",
      OPENAI_API_KEY: "",
      OPENROUTER_API_KEY: "",
      DATABASE_URL: databaseUrl,
      DATABASE_URL_UNPOOLED: databaseUrl,
      RACEPREDICTOR_CLOUD_MODE: "enabled",
      RACEPREDICTOR_DATA_SOURCE: "online-fixture",
      RACEPREDICTOR_E2E_OWNER_AUTH_ENABLED: "true",
      RACEPREDICTOR_COACH_UI_ENABLED: "true",
      RACEPREDICTOR_COACH_CHAT_ENABLED: "true",
      RACEPREDICTOR_NEXT_DIST_DIR: ".next-e2e-external-coach-review",
    },
  },
});
