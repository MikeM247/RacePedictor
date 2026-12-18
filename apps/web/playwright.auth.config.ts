import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { e2eRepositoryRoot, e2eRoot } from "./e2e/fixture-paths.ts";

const port = 3313;
const baseURL = `http://127.0.0.1:${port}`;
const googleConfigured = process.env.RACEPREDICTOR_E2E_GOOGLE_CONFIGURED === "true";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "owner-auth.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: path.join(e2eRoot, "auth-test-results"),
  reporter: [["list"], ["json", { outputFile: path.join(e2eRoot, "results", "auth.json") }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ["--host-resolver-rules=MAP owner-auth.test 127.0.0.1", "--no-proxy-server"] } } }],
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    cwd: path.join(e2eRepositoryRoot, "apps", "web"),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      RACEPREDICTOR_MILESTONE_HOME_ENABLED: "false",
      RACEPREDICTOR_NEXT_DIST_DIR: `.next-e2e-auth-${process.env.RACEPREDICTOR_E2E_RUN_ID}`,
      // Dummy credentials only; OAuth requests are intercepted by the browser tests.
      AUTH_SECRET: "owner-auth-e2e-secret-with-at-least-32-characters",
      AUTH_GITHUB_ID: "owner-auth-e2e-client",
      AUTH_GITHUB_SECRET: "owner-auth-e2e-secret",
      AUTH_GOOGLE_ID: googleConfigured ? "google-e2e-client" : "",
      AUTH_GOOGLE_SECRET: googleConfigured ? "google-e2e-secret" : "",
      RACEPREDICTOR_OWNER_GOOGLE_SUBJECT: googleConfigured ? "google-e2e-owner" : "",
      AUTH_URL: `http://owner-auth.test:${port}`,
      AUTH_TRUST_HOST: "true",
      RACEPREDICTOR_CLOUD_MODE: "enabled",
      RACEPREDICTOR_OWNER_AUTH_CONFIGURED: "true",
      RACEPREDICTOR_OWNER_AUTH_SUBJECT: "github:59341274",
      RACEPREDICTOR_STRAVA_INGESTION_ENABLED: "false",
      RACEPREDICTOR_SECOND_BRAIN_SYNC_ENABLED: "false",
    },
  },
});
