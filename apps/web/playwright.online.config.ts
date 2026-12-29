import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { e2eRepositoryRoot, e2eRoot } from "./e2e/fixture-paths.ts";

const port = Number(process.env.RACEPREDICTOR_E2E_ONLINE_PORT ?? 3312);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["sync-autostart.spec.ts", "calendar-same-dialog.spec.ts", "calendar-day-dialog.spec.ts", "home-calendar-companion.spec.ts", "calendar-month-summary.spec.ts", "online-dashboard.spec.ts", "redesign-coverage.spec.ts", "redesign-home.spec.ts", "redesign-readiness.spec.ts", "f08-recovery.spec.ts", "redesign-training-detail.spec.ts", "redesign-review-consistency.spec.ts", "redesign-responsive.spec.ts", "redesign-accessibility.spec.ts", "openrouter-coach-settings.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: path.join(e2eRoot, "online-test-results"),
  reporter: [["list"], ["json", { outputFile: path.join(e2eRoot, "results", "online.json") }]],
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    cwd: path.join(e2eRepositoryRoot, "apps", "web"),
    url: baseURL,
    reuseExistingServer: process.env.RACEPREDICTOR_E2E_REUSE_SERVER === "1",
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      RACEPREDICTOR_CLOUD_MODE: "enabled",
      RACEPREDICTOR_MILESTONE_HOME_ENABLED: process.env.RACEPREDICTOR_MILESTONE_HOME_ENABLED ?? "false",
      RACEPREDICTOR_NEXT_DIST_DIR: `.next-e2e-online-${process.env.RACEPREDICTOR_E2E_RUN_ID}`,
      RACEPREDICTOR_DATA_SOURCE: "online-fixture",
      // Keep browser fixtures from inheriting a developer's or deployment's
      // database URL; individual journeys mock their HTTP data sources.
      DATABASE_URL: "postgresql://e2e:e2e@127.0.0.1:1/e2e?connect_timeout=1",
      // Protected online fixture pages use the fixed synthetic test actor;
      // production accepts only the configured GitHub owner session.
      RACEPREDICTOR_E2E_OWNER_AUTH_ENABLED: "true",
      RACEPREDICTOR_COACH_UI_ENABLED: "true",
      RACEPREDICTOR_COACH_CHAT_ENABLED: "true",
    },
  },
});
