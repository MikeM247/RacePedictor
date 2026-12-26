import { defineConfig } from "@playwright/test";
import online from "./playwright.online.config.ts";

const webServer = online.webServer;
if (!webServer || Array.isArray(webServer)) throw new Error("Expected one synthetic fixture server");
export default defineConfig({
  ...online,
  testMatch: ["calendar-first.spec.ts"],
  webServer: { ...webServer, env: { ...webServer.env, RACEPREDICTOR_CALENDAR_MONTH_SUMMARY_ENABLED: "true", RACEPREDICTOR_MILESTONE_HOME_ENABLED: "true" } },
});
