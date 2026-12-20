import { expect, test, type Page } from "@playwright/test";
import { milestoneHomeImages, milestoneHomeTimeline, milestoneHomeTraining } from "./milestone-home-fixture.ts";

async function fixture(page: Page) {
  const counts = { summary: 0, timeline: 0, images: 0, appearance: 0, posts: 0, polls: 0 };
  let status: "queued" | "completed" | "failed" = "queued";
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
        if (counts.summary > 1) await gate;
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
        else if (counts.posts) counts.polls++;
        return reply({ job: counts.posts ? {
          jobId: "synthetic", status, availableAt: "2026-10-30T10:00:00Z",
          result: { added: 1, updated: 0, unchanged: 0 },
        } : null });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/dashboard");
  await expect(page.locator(".training-summary--last")).toContainText("Morning run");
  await expect(page.locator("#next-goal")).toContainText("Oldies");
  return {
    counts, release,
    complete: () => { status = "completed"; },
    fail: () => { status = "failed"; },
  };
}

async function navigate(page: Page, path: string) {
  await page.locator('a[href="' + path + '"]:visible').first().click();
  await expect(page).toHaveURL(new RegExp(path + "$"));
}

test("warm Home uses the same validated snapshot with no repeat reads", async ({ page }) => {
  const { counts, release } = await fixture(page);
  try {
    await navigate(page, "/dashboard/activities");
    await expect(page.getByText("No activities yet")).toBeVisible();
    await navigate(page, "/dashboard");
    await expect(page.locator(".training-summary--last")).toContainText("Morning run");
    await expect(page.locator("#next-goal")).toContainText("Oldies");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect(counts).toMatchObject({ summary: 1, timeline: 1, appearance: 1, images: 1 });
  } finally { release(); }
});

for (const path of ["on Home", "while away", "from Training"]) {
  test("Sync refreshes Home once after the dialog closes " + path, async ({ page }) => {
    const { counts, complete, release } = await fixture(page);
    try {
      if (path === "from Training") await navigate(page, "/dashboard/activities");
      await page.getByRole("button", { name: "Sync", exact: true }).click();
      await page.getByRole("button", { name: "Sync latest activities" }).click();
      await expect(page.getByRole("dialog")).toContainText("Sync queued");
      await page.getByRole("button", { name: "Close sync dialog" }).click();
      if (path === "while away") await navigate(page, "/dashboard/activities");
      expect(counts.summary).toBe(1);
      complete();
      await expect.poll(() => counts.polls).toBe(1);
      if (path !== "on Home") await navigate(page, "/dashboard");
      await expect.poll(() => counts.summary).toBe(2);
      await expect(page.locator(".training-summary--last")).toContainText("Morning run");
      release();
      await expect(page.locator(".training-summary--last")).toContainText("Newly synced run");
      await page.getByRole("button", { name: "Sync", exact: true }).click();
      await expect(page.getByRole("dialog")).toContainText("Sync complete");
      expect(counts).toMatchObject({ posts: 1, timeline: 2, summary: 2, images: 1, appearance: 1 });
    } finally { release(); }
  });
}

test("a failed Sync leaves Home data intact without a completion refresh", async ({ page }) => {
  const { counts, fail, release } = await fixture(page);
  try {
    await page.getByRole("button", { name: "Sync", exact: true }).click();
    await page.getByRole("button", { name: "Sync latest activities" }).click();
    await expect(page.getByRole("dialog")).toContainText("Sync queued");
    fail();
    await page.getByRole("button", { name: "Check status" }).click();
    await expect(page.getByRole("dialog")).toContainText("Sync stopped before finishing");
    await page.getByRole("button", { name: "Close sync dialog" }).click();
    await expect(page.locator(".training-summary--last")).toContainText("Morning run");
    expect(counts).toMatchObject({ posts: 1, timeline: 1, summary: 1 });
  } finally { release(); }
});
