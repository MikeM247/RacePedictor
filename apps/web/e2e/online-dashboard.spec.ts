import { expect, test, type Page } from "@playwright/test";
import { expectAxeClean } from "./test-helpers.ts";

test("Calendar history requests latest sync and checks its status", async ({ page }) => {
  let completed = false;
  let requests = 0;
  let releasePost!: () => void;
  const postGate = new Promise<void>((resolve) => { releasePost = resolve; });
  await page.route("**/api/v1/providers/strava/status", route => route.fulfill({ json: { data: { connection: { displayStatus: "connected" } } } }));
  await page.route("**/api/v1/providers/strava/backfill", route => route.fulfill({ json: { data: { jobs: [] } } }));
  await page.route("**/api/v1/activities**", route => route.fulfill({ json: { data: { items: [] } } }));
  await page.route("**/api/v1/providers/strava/sync-latest", async route => {
    if (route.request().method() === "POST") { requests++; expect(route.request().postDataJSON()).toEqual({}); await postGate; }
    const job = requests ? { jobId: "synthetic", status: completed ? "completed" : "queued", createdAt: "2026-12-18T08:00:00Z", updatedAt: "2026-12-18T08:01:00Z", availableAt: "2026-12-18T08:00:00Z", completedAt: completed ? "2026-12-18T08:01:00Z" : null, attemptCount: 1, diagnosticCode: null, ...(completed ? { result: { added: 1, updated: 0, unchanged: 2 } } : {}) } : null;
    return route.fulfill({ status: route.request().method() === "POST" ? 202 : 200, json: { data: { job } } });
  });
  await page.goto("/dashboard");
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/dashboard\/calendar(?:\?|$)/u);
  await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Activity history", exact: true }).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  const sync = page.getByRole("dialog", { name: "Sync with Strava" });
  await sync.getByRole("button", { name: "Sync latest activities" }).click();
  await expect(sync).toContainText("Requesting sync");
  await expect(sync.getByRole("button", { name: "Sync in progress" })).toBeDisabled();
  await sync.getByRole("button", { name: "Close sync dialog" }).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(sync.getByRole("button", { name: "Sync latest activities" })).toBeDisabled();
  releasePost();
  await expect(sync).toContainText("Sync queued");
  await sync.getByRole("button", { name: "Close sync dialog" }).click();
  await page.goto("/dashboard/calendar");
  await page.getByRole("button", { name: "Sync", exact: true }).click();
  await expect(sync.getByRole("button", { name: "Sync in progress" })).toBeDisabled();
  completed = true;
  await sync.getByRole("button", { name: "Check status" }).click();
  await expect(sync).toContainText("Sync complete. 1 added · 0 updated · 2 unchanged.");
  await page.screenshot({ path: "../../scratch/sync-latest-training.png", fullPage: true });
  expect(requests).toBe(1);
});

test("mobile navigation opens Calendar and marks it current", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/dashboard\/calendar(?:\?|$)/u);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
});

const localDate = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const dashboard = {
  fetchStatus: "success",
  stale: { isStale: false },
  data: {
    predictionSummary: { athleteId: "athlete-a", targetDistanceM: 10_000, predictedTimeS: 3000, predictedPaceSecPerKm: 300, bandLowS: 2940, bandHighS: 3060, modelVersion: "cloud-live", generatedAt: "2026-08-10T12:00:00.000Z" },
    predictionOptions: [],
    driverContributions: [{ key: "distance", label: "Recent distance", contributionPct: 12, direction: "positive", confidence: 0.8 }],
    featureTrendPoints: [{ weekStart: "2026-08-03", featureKey: "distance", featureLabel: "Distance", value: 28, unit: "km" }],
    importProgress: { importId: "cloud-workouts", status: "completed", stagedCount: 3, normalizedCount: 3, duplicateCount: 0, rejectedCount: 0, updatedAt: "2026-08-10T12:00:00.000Z" },
  },
};

const status = {
  athleteId: "athlete-a",
  providerConnection: { state: "current", lastSuccessfulAt: "2026-08-10T11:00:00.000Z", staleAfter: null, provider: "strava", displayStatus: "connected", lastProviderContactAt: "2026-08-10T11:00:00.000Z" },
  ingestion: { state: "current", lastSuccessfulAt: "2026-08-10T11:05:00.000Z", staleAfter: null, lastEventAt: "2026-08-10T11:00:00.000Z", lastCanonicalUpdateAt: "2026-08-10T11:05:00.000Z", pendingJobs: 0, failedJobs: 0 },
  activityData: { state: "current", lastSuccessfulAt: "2026-08-10T11:05:00.000Z", staleAfter: null, latestActivityAt: "2026-08-10T10:00:00.000Z", lastCanonicalUpdateAt: "2026-08-10T11:05:00.000Z" },
  localDevice: { state: "stale", lastSuccessfulAt: "2026-08-01T10:00:00.000Z", staleAfter: "2026-08-02T10:00:00.000Z", deviceName: "Home computer", deviceStatus: "active", pairedAt: "2026-07-30T10:00:00.000Z", lastSeenAt: "2026-08-01T10:00:00.000Z", lastErrorCode: null },
  secondBrain: { state: "stale", lastSuccessfulAt: "2026-08-01T09:00:00.000Z", staleAfter: "2026-08-03T09:00:00.000Z", latestRevision: 7, publishedAt: "2026-08-01T09:00:00.000Z" },
  updatedAt: "2026-08-10T12:00:00.000Z",
};

const plan = {
  id: "plan-a", athleteId: "athlete-a", goalId: "goal-a", goalRevision: 1, routineRevision: 1,
  version: 2, revision: 2, startsOn: "2026-08-10", endsOn: "2026-08-16", timezone: "Africa/Johannesburg",
  weeklyStructure: [{ weekStartsOn: "2026-08-10", focus: "Safe aerobic consistency", sessionIds: ["run-a"] }],
  workouts: [{ id: "run-a", kind: "run", scheduledDate: "2026-08-10", title: "Cloud easy run", purpose: "Aerobic base", prescription: "Run easily for 30 minutes.", cautions: [], durationMinutes: 30 }],
  contextArtifactId: "context-a", createdAt: "2026-08-09T08:00:00.000Z",
  approval: { goalRationale: "Approved goal", rationale: "Version 1.1.0 approved safe start", summary: "Approved plan", assumptions: [], cautions: [], sourceHistoryFingerprint: "a".repeat(64), contentHash: "b".repeat(64) },
  status: "active", activatedAt: "2026-08-09T09:00:00.000Z", activatedBy: "user",
};

const previousPlan = {
  ...plan,
  id: "plan-previous",
  version: 1,
  revision: 2,
  workouts: [{ ...plan.workouts[0], id: "run-previous", title: "Previous easy run" }],
  weeklyStructure: [{ ...plan.weeklyStructure[0], sessionIds: ["run-previous"] }],
  approval: { ...plan.approval, rationale: "Version 1.0.0 initial approved plan", contentHash: "c".repeat(64) },
  status: "retired",
  retiredAt: "2026-08-09T09:00:00.000Z",
  activatedAt: undefined,
  activatedBy: undefined,
};

async function mockDashboard(page: Page, overview = dashboard) {
  await page.route("**/api/v1/dashboard/overview", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(overview) }));
  await page.route("**/api/v1/sync/status", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: status }) }));
  await page.route("**/api/v1/coaching/today", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: {
    athleteId: "athlete-a", date: "2026-08-10", sessionId: "run-a", message: "Follow the approved session as written; the online dashboard has not adapted it.", source: "fallback", generatedAt: "2026-08-10T12:00:00.000Z", idempotencyKey: "cloud-today:athlete-a:2026-08-10:run-a", timezone: "Africa/Johannesburg", state: "upcoming", status: "upcoming", goal: null, plan: { id: "plan-a", version: 1, startsOn: "2026-08-10", endsOn: "2026-08-16" }, planVersion: 1, session: null, localCue: "Read-only approved plan.", scheduleWarnings: [], stale: { isStale: false, reason: null }, links: { plan: "/dashboard/plan", calendar: "/dashboard/calendar", session: null },
  } }) }));
}

const startupViewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
  { name: "narrow-mobile", width: 320, height: 568 },
  { name: "landscape", width: 844, height: 390 },
];

async function holdStartup(page: Page) {
  await mockDashboard(page);
  let releaseOverview!: () => void;
  const overviewReady = new Promise<void>((resolve) => { releaseOverview = resolve; });
  await page.route("**/api/v1/dashboard/overview", async (route) => {
    await overviewReady;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(dashboard) });
  });
  return releaseOverview;
}

for (const viewport of startupViewports) {
test(`branded startup fills ${viewport.name} until dashboard data arrives`, async ({ page }, testInfo) => {
  await page.setViewportSize(viewport);
  const releaseOverview = await holdStartup(page);
  try {
    await page.goto("/dashboard/readiness");
    const splash = page.getByRole("status", { name: "Loading Race Predictor" });
    await expect(splash).toBeVisible();
    await expect(splash).toHaveCSS("background-color", "rgb(21, 28, 41)");
    expect(await splash.boundingBox()).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
    await expect(splash).toHaveText("RACEPREDICTOR");
    await expect(splash.locator("button, a, input, svg")).toHaveCount(0);
    const emblem = splash.locator("img");
    await expect(emblem).toHaveJSProperty("src", new URL("/racepredictor-navy-512.png", page.url()).href);
    await expect(emblem).toHaveAttribute("alt", "");
    await expect.poll(() => emblem.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    expect((await emblem.boundingBox())?.width).toBeLessThanOrEqual(212);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeHidden();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[hidden]"))).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`startup-${viewport.name}.png`), style: "nextjs-portal { display: none; }" });
    if (viewport.name === "desktop") {
      for (const width of [1099, 1100, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await splash.boundingBox()).toEqual({ x: 0, y: 0, width, height: 900 });
      }
    }
  } finally {
    releaseOverview();
  }
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Current-fitness estimate" })).toBeVisible();
});
}

test("branded startup uses a warm browser-cached emblem", async ({ page }) => {
  // Playwright HTTP routing disables the browser cache. Stub only fetch here,
  // leaving the real image transport and HTTP cache enabled for this case.
  await page.addInitScript(({ overview, syncStatus }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === "/api/v1/dashboard/overview") {
        await new Promise<void>((resolve) => window.addEventListener("release-branded-startup", () => resolve(), { once: true }));
        return Response.json(overview);
      }
      if (url.pathname === "/api/v1/sync/status") return Response.json({ data: syncStatus });
      return originalFetch(input, init);
    };
  }, { overview: dashboard, syncStatus: status });
  try {
    await page.goto("/racepredictor-navy-512.png");
    await expect.poll(() => page.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.goto("/dashboard/readiness");
    const emblem = page.getByRole("status", { name: "Loading Race Predictor" }).locator("img");
    await expect.poll(() => emblem.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    const timing = await page.evaluate(() => {
      const entry = performance.getEntriesByType("resource").find((resource) => resource.name.endsWith("/racepredictor-navy-512.png")) as PerformanceResourceTiming | undefined;
      return entry && { transferSize: entry.transferSize, decodedBodySize: entry.decodedBodySize };
    });
    // Next's development asset server revalidates cached files (304); permit
    // response headers, but no second transfer of the image body.
    expect(timing?.transferSize).toBeLessThanOrEqual(300);
    expect(timing?.decodedBodySize).toBeGreaterThan(0);
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("release-branded-startup")));
  }
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
});

test.describe("server-rendered startup", () => {
  test.use({ javaScriptEnabled: false });
  test("shared fallback includes the brand emblem before hydration", async ({ page }, testInfo) => {
    await page.goto("/dashboard/readiness");
    const splash = page.getByRole("status", { name: "Loading Race Predictor" });
    await expect(splash).toBeVisible();
    await expect(splash).toHaveText("RACEPREDICTOR");
    await expect(splash.locator("img")).toHaveJSProperty("src", new URL("/racepredictor-navy-512.png", page.url()).href);
    await expect.poll(() => splash.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("startup-route-fallback.png") });
  });
});

test("branded startup does not wait for a cold image download", async ({ page }) => {
  const releaseOverview = await holdStartup(page);
  let releaseEmblem!: () => void;
  const emblemReady = new Promise<void>((resolve) => { releaseEmblem = resolve; });
  await page.route("**/racepredictor-navy-512.png", async (route) => {
    await emblemReady;
    await route.continue();
  });
  try {
    await page.goto("/dashboard/readiness", { waitUntil: "domcontentloaded" });
    const splash = page.getByRole("status", { name: "Loading Race Predictor" });
    await expect(splash).toBeVisible();
    await expect(splash).toHaveCSS("background-color", "rgb(21, 28, 41)");
    expect(await splash.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(0);
    releaseOverview();
    await expect(splash).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Current-fitness estimate" })).toBeVisible();
  } finally {
    releaseEmblem();
    releaseOverview();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("branded startup falls back without blocking readiness when the image fails", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const releaseOverview = await holdStartup(page);
  await page.route("**/racepredictor-navy-512.png", (route) => route.abort());
  try {
    await page.goto("/dashboard/readiness");
    const splash = page.getByRole("status", { name: "Loading Race Predictor" });
    await expect(splash).toBeVisible();
    await expect(splash).toHaveCSS("background-color", "rgb(21, 28, 41)");
    await expect(splash).toHaveText("RACEPREDICTOR");
    expect(await splash.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth === 0)).toBe(true);
    await expect(splash.locator("img")).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("startup-image-failed.png"), style: "nextjs-portal { display: none; }" });
  } finally {
    releaseOverview();
  }
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Current-fitness estimate" })).toBeVisible();
});


test("installed launch starts on navy and releases Home at hydration", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  await page.route("**/*.js*", async route => {
    await pending;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "commit" });
    const splash = page.getByRole("status", { name: "Loading Race Predictor" });
    await expect(splash).toHaveText("RACEPREDICTOR");
    await expect(page.locator("html")).toHaveCSS("background-color", "rgb(21, 28, 41)");
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#151c29");
    expect(await splash.locator("div").evaluate(el => getComputedStyle(el, "::before").animationName)).toBe("none");
    const manifest = await page.request.get("/manifest.webmanifest");
    expect(await manifest.json()).toMatchObject({
      start_url: "/", background_color: "#151c29", theme_color: "#151c29",
      icons: [192, 512].map(size => ({ src: `/racepredictor-navy-${size}.png`, sizes: `${size}x${size}` })),
    });
  } finally {
    resume();
  }
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
});

test("online readiness details stay useful while the local device and Second Brain are stale", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/dashboard/readiness");
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
  await page.getByText("Data freshness", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Independent freshness signals" })).toBeVisible();
  await expect(page.getByText("Workout data").locator("..").getByText("Current", { exact: true })).toBeVisible();
  await expect(page.getByText("Local sync device").locator("..").getByText("Stale", { exact: true })).toBeVisible();
  await expect(page.getByText("Second Brain context").locator("..").getByText("Stale", { exact: true })).toBeVisible();
  await expect(page.getByText("Local sync can be offline while cloud workouts remain current.")).toBeVisible();
  await expect(page.getByText("Workout ingestion does not imply an AI review or a training-plan change.")).toBeVisible();
  await expect(page.getByText("50:00")).toBeVisible();
});

test("online dashboard exposes a recoverable service error", async ({ page }) => {
  await page.route("**/api/v1/dashboard/overview", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Unavailable", details: [] } }) }));
  await page.route("**/api/v1/sync/status", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: status }) }));
  await page.goto("/dashboard/readiness");
  await expect(page.getByRole("status", { name: "Loading Race Predictor" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Current-fitness estimate" })).toBeVisible();
  await expect(page.getByText("Online dashboard data is temporarily unavailable.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("online Activities renders cloud-enveloped Strava data without a client crash", async ({ page }) => {
  const browserErrors: Error[] = [];
  page.on("pageerror", (error) => browserErrors.push(error));
  const activity = {
    id: "activity-a", athleteId: "athlete-a", title: "Morning Strava Run",
    occurredAt: "2026-08-11T04:00:00.000Z", localOccurredAt: "2026-08-11T06:00:00.000+02:00",
    sport: "run", distanceM: 10_000, elapsedTimeS: 3_000, avgPaceSecPerKm: 300,
    elevationGainM: 100, hrAvailable: true, cadenceAvailable: true,
  };
  await page.route("**/api/v1/activities**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path === "/api/v1/activities/activity-a"
      ? { data: { activity: {
        ...activity, endedAt: "2026-08-11T04:50:00.000Z", sourceType: "strava",
        sourceActivityId: "strava-a", elevationLossM: 90, dedupeHash: "a".repeat(64),
        createdAt: "2026-08-11T05:00:00.000Z", splits: [], routeSignature: null,
      } } }
      : { data: { items: [activity] } };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.setViewportSize({ width: 1024, height: 844 });
  await page.goto("/dashboard/activities");
  await expect(page.getByRole("heading", { name: "Recent activities" })).toBeVisible();
  await expect(page.getByText("Morning Strava Run")).toBeVisible();
  await page.getByRole("button", { name: /Morning Strava Run/u }).click();
  await expect(page).toHaveURL(/activityId=activity-a/u);
  const detail = page.getByRole("dialog", { name: "Morning Strava Run" });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Morning Strava Run" })).toBeFocused();
  await expect(detail.locator(".detail-back-button")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Recent activities" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Morning Strava Run" })).toBeFocused();
  expect(browserErrors).toEqual([]);
});

test("Training keeps a queued Strava import and its failure diagnostic visible", async ({ page }) => {
  let jobStatus: "queued" | "completed" | "failed" = "queued";
  await page.route("**/api/v1/activities**", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: { items: [] } }),
  }));
  await page.route("**/api/v1/providers/strava/backfill", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: { jobs: [{
      jobId: "backfill-a", status: jobStatus, createdAt: "2026-09-26T17:00:00.000Z",
      updatedAt: "2026-09-26T17:05:00.000Z", availableAt: "2026-09-26T17:00:00.000Z",
      completedAt: jobStatus === "completed" ? "2026-09-26T17:05:00.000Z" : null, attemptCount: 1,
      diagnosticCode: jobStatus === "failed" ? "STRAVA_PAYLOAD_INVALID" : null,
    }] } }),
  }));
  await page.goto("/dashboard/activities");
  const notice = page.getByRole("region", { name: "Strava import status" });
  await expect(notice).toContainText("Queued");
  await expect(page.getByRole("heading", { name: "No activities yet" })).toBeVisible();
  await page.reload();
  await expect(notice).toContainText("Queued");
  jobStatus = "completed";
  await notice.getByRole("button", { name: "Refresh status" }).click();
  await expect(notice).toContainText("Finished");
  await expect(notice).toContainText("does not confirm every workout was accepted");
  jobStatus = "failed";
  await notice.getByRole("button", { name: "Refresh status" }).click();
  await expect(notice).toContainText("Diagnostic code: STRAVA_PAYLOAD_INVALID");
});

test("online Activities handles a malformed success envelope as a recoverable error", async ({ page }) => {
  const browserErrors: Error[] = [];
  page.on("pageerror", (error) => browserErrors.push(error));
  await page.route("**/api/v1/activities**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: {} }),
  }));

  await page.goto("/dashboard/activities");
  await expect(page.locator(".activity-list-error")).toContainText("Could not load training history.");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("online Plan selects an approved version while Calendar remains prescription-safe", async ({ page }) => {
  let active: Record<string, unknown> = plan;
  let history: Record<string, unknown>[] = [plan, previousPlan];
  await page.route("**/api/v1/coaching/plans/active", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: active }) }));
  await page.route("**/api/v1/coaching/plans/history", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { plans: history } }) }));
  await page.route("**/api/v1/coaching/plans/plan-previous/activate", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ expectedActivePlanId: "plan-a" });
    const { retiredAt: _retiredAt, ...previousBody } = previousPlan;
    const { activatedAt: _activatedAt, activatedBy: _activatedBy, ...activeBody } = plan;
    const selected = { ...previousBody, revision: 3, status: "active", activatedAt: "2026-08-10T13:00:00.000Z", activatedBy: "user" };
    const retired = { ...activeBody, revision: 3, status: "retired", retiredAt: "2026-08-10T13:00:00.000Z" };
    active = selected;
    history = [retired, selected];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { activePlan: selected, retiredPlan: retired, reused: false } }) });
  });
  await page.route("**/api/v1/coaching/today", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { stale: { isStale: false } } }) }));
  await page.route("**/api/v1/coaching/calendar**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { from: "2026-08-10", to: "2026-08-16", sessions: [{ ...plan.workouts[0], prescribedDate: "2026-08-10", effectiveDate: "2026-08-10", originalDate: "2026-08-10", status: "upcoming", revision: 2, warnings: [] }] } }) }));

  await page.goto("/dashboard/plan");
  await expect(page.getByText("Online plan control")).toBeVisible();
  await expect(page.getByText("Coaching version 1.1.0").first()).toBeVisible();
  // The active-plan overview presents the compact session title as its primary
  // text, rather than inventing a second heading level for every session.
  await expect(page.getByRole("region", { name: "Sessions by explicit calendar week" }).getByText("Cloud easy run", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Create a plan/u })).toHaveCount(0);
  await page.getByText("Coaching version 1.0.0").click();
  await page.getByRole("button", { name: "Make this approved plan active" }).click();
  await expect(page.getByRole("heading", { name: "Make coaching version 1.0.0 active?" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm activation" }).click();
  await expect(page.getByRole("alertdialog", { name: "Make coaching version 1.0.0 active?" })).toContainText("Home and Calendar use this approved version.");

  // At desktop width the month selects a day, whose summary opens a record.
  await page.setViewportSize({ width: 1200, height: 844 });
  await page.goto("/dashboard/calendar?date=2026-08-10");
  const pastDay = page.locator(".calendar-day").filter({ hasText: "Cloud easy run" });
  await pastDay.click();
  await page.getByRole("complementary", { name: "Selected day" }).getByRole("button", { name: "View planned session: Cloud easy run" }).click();
  const pastDetails = page.getByRole("dialog", { name: "Plan details" });
  await expect(pastDetails.getByRole("heading", { name: "Cloud easy run" })).toBeVisible();
  await expect(pastDetails.getByText("Past sessions can only be recorded as skipped. The approved source remains unchanged.")).toBeVisible();
  await expectAxeClean(page, "F03 Calendar details dialog");
  await expect(pastDetails.getByRole("button", { name: "Review move" })).toHaveCount(0);
});

test("online Calendar saves a reasoned amendment to a future owner session", async ({ page }) => {
  const today = localDate();
  const futureDate = addDays(today, 2);
  const planEnd = addDays(today, 14);
  const original = {
    id: "run-future", kind: "run", scheduledDate: futureDate, title: "Cloud future run",
    purpose: "Build aerobic consistency.", prescription: "Run easily for 40 minutes.",
    cautions: [], durationMinutes: 40, distanceMeters: 6500, intensityRpe: 3,
  };
  let session = {
    ...original, prescribedDate: futureDate, effectiveDate: futureDate, originalDate: futureDate,
    status: "upcoming", revision: 1, warnings: [], original, amendments: [],
  } as Record<string, unknown>;

  await page.route("**/api/v1/coaching/plans/active", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ data: { ...plan, startsOn: today, endsOn: planEnd, timezone: "Africa/Johannesburg" } }),
  }));
  await page.route("**/api/v1/coaching/today", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: { stale: { isStale: false } } }),
  }));
  await page.route("**/api/v1/coaching/calendar**", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({
        operation: "amend", expectedRevision: 1,
        reason: "Work travel requires a shorter treadmill session.",
        changes: { prescription: "Run easily for 30 minutes on the treadmill." },
      });
      const amendment = {
        id: "amendment-online", actor: "synthetic", planId: plan.id, sessionId: original.id, expectedRevision: 1,
        before: { prescription: original.prescription }, after: { prescription: body.changes.prescription }, operation: "amend", reason: body.reason,
        changedAt: new Date().toISOString(), changedFields: ["prescription"], resultingRevision: 2,
      };
      session = { ...session, prescription: body.changes.prescription, revision: 2, amendments: [amendment] };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { session, operation: "amend" } }) });
      return;
    }
    const params = new URL(route.request().url()).searchParams;
    await route.fulfill({ json: { data: {
      from: params.get("from"), to: params.get("to"), sessions: [session],
      planReadStatus: "active", scheduleReadStatus: "effective", timezone: "Africa/Johannesburg",
    } } });
  });

  await page.goto(`/dashboard/calendar?date=${futureDate}`);
  const futureDay = page.locator(".calendar-day").filter({ hasText: "Cloud future run" });
  await futureDay.click();
  const details = page.getByRole("dialog", { name: /^Day details/ });
  let card = details.locator("#session-run-future");
  await card.getByRole("button", { name: "Amend session" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend future session" });
  await expect(dialog.getByRole("button", { name: "Save reasoned amendment" })).toBeDisabled();
  await expectAxeClean(page, "F05 Calendar amendment dialog");
  await dialog.getByLabel("Prescription").fill("Run easily for 30 minutes on the treadmill.");
  await dialog.getByLabel("Reason for this amendment").fill("Work travel requires a shorter treadmill session.");
  await dialog.getByRole("button", { name: "Save reasoned amendment" }).click();

  await expect(page.getByRole("status").filter({ hasText: "approved source and your reason are preserved" })).toBeVisible();
  await futureDay.click();
  card = details.locator("#session-run-future");
  await expect(card).toContainText("Current prescription: Run easily for 30 minutes on the treadmill.");
  await card.getByText("Change history (1)").click();
  await expect(card).toContainText("Work travel requires a shorter treadmill session.");
  await expect(card).toContainText("No AI review is claimed");
});

test("online Plan keeps a conflict and duplicate protection inside the reviewed activation dialog", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/v1/coaching/plans/active", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: plan }) }));
  await page.route("**/api/v1/coaching/plans/history", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { plans: [plan, previousPlan] } }) }));
  await page.route("**/api/v1/coaching/plans/plan-previous/activate", (route) => {
    writes += 1;
    expect(route.request().postDataJSON()).toEqual({ expectedActivePlanId: "plan-a" });
    return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "CONFLICT", message: "changed", details: [] } }) });
  });
  await page.goto("/dashboard/plan");
  await page.getByText("Coaching version 1.0.0").click();
  await expectAxeClean(page, "F05 expanded approved plan version");
  await page.getByRole("button", { name: "Make this approved plan active" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Make coaching version 1.0.0 active?" });
  await dialog.getByRole("button", { name: "Confirm activation" }).dblclick();
  await expect(dialog.getByText(/Plan information changed while this confirmation was open/)).toBeVisible();
  await expectAxeClean(page, "F07 Plan activation conflict dialog");
  expect(writes).toBe(1);
  await dialog.getByRole("button", { name: "Check current Plan" }).click();
  await expect(dialog.getByRole("button", { name: "Return to review" })).toBeVisible();
  await dialog.getByRole("button", { name: "Return to review" }).click();
  await expect(page.getByRole("heading", { name: "Approved plan version history" })).toBeFocused();
  expect(writes).toBe(1);
});

test("online Calendar records a past session as skipped without changing its approved source", async ({ page }) => {
  const today = localDate();
  const pastDate = addDays(today, -1);
  const original = {
    id: "run-past", kind: "run", scheduledDate: pastDate, title: "Thursday hilly run",
    purpose: "Build controlled climbing strength.", prescription: "Run the approved hilly route.",
    cautions: [], durationMinutes: 60, distanceMeters: 8500, intensityRpe: 6,
  };
  let session = {
    ...original, prescribedDate: pastDate, effectiveDate: pastDate, originalDate: pastDate,
    status: "upcoming", revision: 2, warnings: [], original, amendments: [],
  } as Record<string, unknown>;

  await page.route("**/api/v1/coaching/plans/active", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ data: { ...plan, startsOn: pastDate, endsOn: addDays(today, 14), timezone: "Africa/Johannesburg" } }),
  }));
  await page.route("**/api/v1/coaching/today", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: { stale: { isStale: false } } }),
  }));
  await page.route("**/api/v1/coaching/calendar**", async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toMatchObject({
        operation: "skip", expectedRevision: 2, reason: "Skipped by athlete.",
      });
      const amendment = {
        id: "past-skip", actor: "synthetic", planId: plan.id, sessionId: original.id, expectedRevision: 2,
        before: { status: "upcoming" }, after: { status: "skipped" }, operation: "skip", reason: "Skipped by athlete.",
        changedAt: new Date().toISOString(), changedFields: ["status"], resultingRevision: 3,
      };
      session = { ...session, status: "skipped", revision: 3, amendments: [amendment] };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { session, operation: "skip" } }) });
      return;
    }
    const params = new URL(route.request().url()).searchParams;
    await route.fulfill({ json: { data: {
      from: params.get("from"), to: params.get("to"), sessions: [session],
      planReadStatus: "active", scheduleReadStatus: "effective", timezone: "Africa/Johannesburg",
    } } });
  });

  await page.goto(`/dashboard/calendar?date=${pastDate}`);
  const pastDay = page.locator(".calendar-day").filter({ hasText: "Thursday hilly run" });
  await pastDay.click();
  const details = page.getByRole("dialog", { name: /^Day details/ });
  let card = details.locator("#session-run-past");
  await expect(card.getByText("Past sessions can only be recorded as skipped.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Amend session" })).toHaveCount(0);
  await card.getByRole("button", { name: "Record skipped" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Confirm skip" });
  await dialog.getByLabel("Reason for this change").fill("Skipped by athlete.");
  await dialog.getByRole("button", { name: "Confirm change" }).click();

  await expect(page.getByRole("status").filter({ hasText: "approved source remains unchanged" })).toBeVisible();
  await pastDay.click();
  card = details.locator("#session-run-past");
  await expect(card).toContainText("run · skipped");
  await expect(card.getByText("Approved source prescription")).toBeVisible();
  await card.getByText("Change history (1)").click();
  await expect(card).toContainText("Skipped by athlete.");
  await expect(card.getByRole("button", { name: "Record skipped" })).toHaveCount(0);
});

test("online Settings connects and disconnects Strava, pairs once, reports status, and revokes only local sync", async ({ page }) => {
  const existing = {
    id: "device_existing", athleteId: "athlete-a", displayName: "Old computer", status: "active" as "active" | "revoked",
    lastAcknowledgedCursor: "12" as string | null, lastSeenAt: "2026-08-01T10:00:00.000Z" as string | null,
    createdAt: "2026-07-30T10:00:00.000Z", revokedAt: null as string | null,
  };
  let current = existing;
  let stravaState: "disconnected" | "connected" = "disconnected";
  let backfillCalls = 0;
  let failNextBackfill = true;
  let backfillQueued = false;
  const stravaConnection = () => ({
    athleteId: "athlete-a", provider: "strava", status: stravaState,
    displayStatus: stravaState, connectedAt: stravaState === "connected" ? "2026-08-10T12:00:00.000Z" : null,
    lastSuccessfulProviderContactAt: stravaState === "connected" ? "2026-08-10T12:01:00.000Z" : null,
    lastSuccessfulSyncAt: null, lastEventReceivedAt: null, lastErrorCode: null,
    updatedAt: "2026-08-10T12:01:00.000Z",
  });
  const oneTimeToken = "rpd1.device_new.abcdefghijklmnopqrstuvwxyz_1234567890-ABCDE";
  await page.route("**/api/v1/auth/session", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ data: { authenticated: true, actor: { activeAthleteId: "athlete-a", userId: "owner-a", credentialKind: "session" }, reason: null } }),
  }));
  await page.route("**/api/v1/sync/devices", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body.athleteId).toBe("athlete-a");
      current = { ...existing, id: "device_new", displayName: body.displayName, lastAcknowledgedCursor: null, lastSeenAt: null, createdAt: "2026-08-10T12:00:00.000Z" };
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ data: { device: current, deviceToken: oneTimeToken } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { devices: [current] } }) });
  });
  await page.route("**/api/v1/sync/devices/device_new", (route) => {
    current = { ...current, status: "revoked", revokedAt: "2026-08-10T12:05:00.000Z" };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { device: current } }) });
  });
  await page.route("**/api/v1/providers/strava/status", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: { connection: stravaConnection() } }),
  }));
  await page.route("**/api/v1/providers/strava/connect", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ athleteId: "athlete-a", returnTo: "/dashboard/settings" });
    stravaState = "connected";
    const origin = new URL(route.request().url()).origin;
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ data: {
      authorizationUrl: `${origin}/dashboard/settings?provider=strava&connection=connected`,
      expiresAt: "2026-08-10T12:10:00.000Z",
    } }) });
  });
  await page.route("**/api/v1/providers/strava/disconnect", async (route) => {
    expect(route.request().method()).toBe("POST");
    stravaState = "disconnected";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: {
      connection: stravaConnection(), providerRevocationConfirmed: true,
    } }) });
  });
  await page.route("**/api/v1/providers/strava/backfill", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { jobs: backfillQueued ? [{
        jobId: "backfill-a", status: "queued", createdAt: "2026-08-10T12:02:00.000Z",
        updatedAt: "2026-08-10T12:02:00.000Z", availableAt: "2026-08-10T12:02:00.000Z",
        completedAt: null, attemptCount: 0,
      }] : [] } }) });
      return;
    }
    expect(route.request().method()).toBe("POST");
    const body = route.request().postDataJSON() as {
      after: string;
      before: string;
      pageSize: number;
      maxPages: number;
      maxActivities: number;
    };
    expect(body.pageSize).toBe(30);
    expect(body.maxPages).toBe(5);
    expect(body.maxActivities).toBe(150);
    expect(Date.parse(body.before) - Date.parse(body.after)).toBe(90 * 24 * 60 * 60 * 1_000);
    backfillCalls += 1;
    if (failNextBackfill) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: {
        code: "UNAVAILABLE", message: "Strava history is temporarily unavailable", details: [],
      } }) });
      return;
    }
    backfillQueued = true;
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ data: {
      jobId: "backfill-a", reused: false, status: "queued", bounds: body,
    } }) });
  });
  await page.route("**/api/v1/operations/status", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ data: {
      state: "warning", processingAllowed: true,
      signals: [{ metric: "providerRequests15Minutes", label: "Provider requests (15 minutes)", value: 70, planningCeiling: 100, warningAt: 70, hardStopAt: 85, state: "warning", ownerAction: "Review usage before enabling additional work." }],
      disclaimer: "Planning ceilings must be revalidated before production.",
    } }),
  }));

  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "Automatic workouts from Strava" })).toBeVisible();
  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await Promise.all([
    page.waitForURL(/connection=connected/u),
    page.getByRole("button", { name: "Connect Strava" }).click(),
  ]);
  const stravaPanel = page.getByRole("region", { name: "Automatic workouts from Strava" });
  await expect(stravaPanel.locator(".status-chip")).toHaveText("Connected");
  await expect(page.getByText("Connect once and completed Strava workouts can arrive automatically.")).toBeVisible();
  await page.getByRole("button", { name: "Import last 90 days" }).click();
  await expect(page.getByText("Strava history is temporarily unavailable")).toBeVisible();
  failNextBackfill = false;
  await page.getByRole("button", { name: "Import last 90 days" }).click();
  await expect(page.getByText("Recent Strava history is queued. Track its status below or in Training.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent Strava imports" })).toContainText("Queued");
  expect(backfillCalls).toBe(2);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Disconnect Strava" }).click();
  await expect(page.getByText("Strava disconnected. Existing workouts and raw history were preserved.")).toBeVisible();
  await expect(stravaPanel.locator(".coach-panel-heading > .status-chip")).toHaveText("Disconnected");

  await page.getByText("Paired computer", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pair and manage a computer" })).toBeVisible();
  await expect(page.getByText("Stale · computer has not synced recently")).toBeVisible();
  await page.getByText("Privacy", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Only selected structured context leaves your computer" })).toBeVisible();
  await page.getByText("Operations", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Operations guardrails" })).toBeVisible();
  await expect(page.getByText("Review usage before enabling additional work.")).toBeVisible();

  await page.getByText("Paired computer", { exact: true }).click();
  await page.getByLabel("Computer name").fill("Race workstation");
  await page.getByRole("button", { name: "Replace paired computer" }).click();
  await expect(page.getByRole("heading", { name: "Save the device credential" })).toBeVisible();
  await expect(page.getByLabel("One-time device credential")).toHaveValue(oneTimeToken);
  await expect(page.getByText("Get-Clipboard | npm run sync:local -- enroll")).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Revoke device" }).click();
  await expect(page.getByText("Device revoked. Strava and your browser session are unchanged.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke device" })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByText("Paired computer", { exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(page.getByLabel("One-time device credential")).toHaveCount(0);
});

test("Home and Calendar expose accessible sync at phone and desktop widths", async ({ page }) => {
  await page.route("**/api/v1/providers/strava/status", route => route.fulfill({ json: { data: { connection: { displayStatus: "connected" } } } }));
  await page.route("**/api/v1/providers/strava/sync-latest", route => route.fulfill({ status: route.request().method() === "POST" ? 503 : 200, json: route.request().method() === "POST" ? { error: { message: "Sync is paused" } } : { data: { job: null } } }));
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/dashboard", "/dashboard/calendar"]) {
      await page.goto(path);
      const trigger = page.getByRole("button", { name: "Sync", exact: true });
      await expect(trigger).toBeVisible();
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Sync with Strava" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Sync latest activities" }).click();
      await expect(dialog.getByRole("status", { name: "Sync status" })).toContainText("Could not confirm the request");
      await expect(dialog.getByRole("button", { name: "Sync latest activities" })).toBeDisabled();
      await dialog.getByRole("button", { name: "Check status" }).click();
      await expect(dialog.getByRole("button", { name: "Sync latest activities" })).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  }
});
