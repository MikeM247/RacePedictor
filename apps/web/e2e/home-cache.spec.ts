import { expect, test, type Page } from "@playwright/test";
import { milestoneHomeImages, milestoneHomeTimeline, milestoneHomeTraining } from "./milestone-home-fixture.ts";

async function fixture(page: Page) {
  const counts = { summary: 0, timeline: 0, images: 0, appearance: 0, posts: 0, polls: 0 };
  let status: "queued" | "completed" | "failed" = "queued";
  let failPoll = false;
  let blockRefresh = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.clock.setFixedTime(new Date("2026-10-30T12:00:00Z"));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    switch (path) {
      case "/api/v1/coaching/milestones":
        counts.timeline++;
        return reply(milestoneHomeTimeline);
      case "/api/v1/coaching/milestones/reviews":
        return reply({ candidates: [] });
      case "/api/v1/coaching/milestone-images":
        counts.images++;
        return reply(milestoneHomeImages);
      case "/api/v1/dashboard/appearance":
        counts.appearance++;
        return reply({ heroImageUrl: "/road-to-comrades-v2.webp" });
      case "/api/v1/dashboard/training-summary": {
        counts.summary++;
        if (blockRefresh) await gate;
        const summary = structuredClone(milestoneHomeTraining);
        if (status === "completed" && summary.lastRun.status === "ready") summary.lastRun.item.title = "Newly synced run";
        return reply(summary);
      }
      case "/api/v1/activities":
        return reply({ items: [] });
      case "/api/v1/providers/strava/backfill":
        return reply({ jobs: [] });
      case "/api/v1/providers/strava/status":
        return reply({ connection: { displayStatus: "connected" } });
      case "/api/v1/providers/strava/sync-latest":
        if (route.request().method() === "POST") counts.posts++;
        else if (counts.posts) { counts.polls++; if (failPoll) return route.fulfill({ status: 503 }); }
        return reply({ job: counts.posts ? {
          jobId: "synthetic", status, createdAt: "2026-10-30T10:00:00Z", updatedAt: "2026-10-30T10:00:00Z", completedAt: status === "completed" ? "2026-10-30T10:00:00Z" : null, availableAt: "2026-10-30T10:00:00Z", attemptCount: 1, diagnosticCode: null,
          result: { added: 1, updated: 0, unchanged: 0 },
        } : null });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/dashboard");
  await expect(page.locator(".training-summary--last")).toContainText("Morning run");
  await expect(page.locator("#next-goal")).toContainText("Oldies");
  blockRefresh = true;
  return {
    counts, release,
    complete: () => { status = "completed"; },
    fail: () => { status = "failed"; },
    failPolling: () => { failPoll = true; },
    resumePolling: () => { failPoll = false; },
  };
}

async function navigate(page: Page, path: string) {
  await page.locator('a[href="' + path + '"]:visible').first().click();
  await expect(page).toHaveURL(new RegExp(path + "$"));
}

test("warm Home uses the same validated snapshot with no repeat reads", async ({ page }) => {
  const { counts, release } = await fixture(page);
  const baseline = { ...counts };
  try {
    await navigate(page, "/dashboard/calendar");
    await navigate(page, "/dashboard");
    await expect(page.locator(".training-summary--last")).toContainText("Morning run");
    await expect(page.locator("#next-goal")).toContainText("Oldies");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect(counts).toMatchObject({ summary: baseline.summary, timeline: baseline.timeline, appearance: baseline.appearance, images: baseline.images });
  } finally { release(); }
});

for (const path of ["on Home", "while away", "from Training"]) {
  test("Sync refreshes Home once after the dialog closes " + path, async ({ page }) => {
    const { counts, complete, release, failPolling, resumePolling } = await fixture(page);
    const baseline = { ...counts };
    try {
      if (path === "from Training") {
        await page.goto("/dashboard/activities");
        await expect(page.getByText("No activities yet")).toBeVisible();
      }
      if (path === "while away") failPolling();
      await page.getByRole("button", { name: "Sync", exact: true }).click();
      await expect(page.getByRole("dialog")).toContainText("Sync queued");
      if (path === "while away") {
        await expect(page.getByRole("dialog")).toContainText("Could not confirm sync status", { timeout: 12000 });
        await page.getByRole("button", { name: "Close sync dialog" }).click();
        await navigate(page, "/dashboard/calendar");
        resumePolling();
      }
      expect(counts.summary).toBe(baseline.summary);
      complete();
      if (path !== "while away") await expect(page.getByRole("dialog")).toContainText("Sync complete", { timeout: 12000 });
      else await expect.poll(() => counts.polls, { timeout: 12000 }).toBeGreaterThanOrEqual(2);
      if (path !== "while away") await page.getByRole("button", { name: "Close sync dialog" }).click();
      if (path !== "on Home") await navigate(page, "/dashboard");
      await expect.poll(() => counts.summary).toBe(baseline.summary + 1);
      if (path !== "from Training") await expect(page.locator(".training-summary--last")).toContainText("Morning run");
      release();
      await expect(page.locator(".training-summary--last")).toContainText("Newly synced run");
      const reloadReads = path === "from Training" ? 1 : 0;
      expect(counts).toMatchObject({ posts: 1, timeline: baseline.timeline + 1, summary: baseline.summary + 1, images: baseline.images + reloadReads, appearance: baseline.appearance + reloadReads });
    } finally { release(); }
  });
}

test("a failed Sync leaves Home data intact without a completion refresh", async ({ page }) => {
  const { counts, fail, release } = await fixture(page);
  const baseline = { ...counts };
  try {
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("Sync queued");
    fail();
    await expect(page.getByRole("dialog")).toContainText("Sync stopped before finishing");
    await page.getByRole("button", { name: "Close sync dialog" }).click();
    await expect(page.locator(".training-summary--last")).toContainText("Morning run");
    expect(counts).toMatchObject({ posts: 1, timeline: baseline.timeline, summary: baseline.summary });
  } finally { release(); }
});
