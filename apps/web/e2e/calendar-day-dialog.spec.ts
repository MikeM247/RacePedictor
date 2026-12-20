import { expect, test, type Page } from "@playwright/test";

const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const activities = Array.from({ length: 8 }, (_, i) => ({ id: `run-${i}`, athleteId: "e2e_athlete", title: i ? `Fixture run ${i}` : "Synthetic 5K", sport: "run", localDate: date, occurredAt: `${date}T05:00:00.000Z`, localOccurredAt: null, distanceM: 5000, elapsedTimeS: 1800, avgPaceSecPerKm: 360, elevationGainM: 40, hrAvailable: false, cadenceAvailable: false }));
async function fixtures(page: Page) {
  await page.route("**/api/v1/coaching/calendar?**", route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: { data: { from: url.searchParams.get("from"), to: url.searchParams.get("to"), timezone: "Africa/Johannesburg", sessions: [], historicalSessions: [], activities, activitiesReadStatus: "available", planReadStatus: "active", scheduleReadStatus: "effective" } } });
  });
  // Supplemental requests never settle until the page closes. The calendar must remain usable.
  for (const endpoint of ["plans/active", "today"]) await page.route(`**/api/v1/coaching/${endpoint}`, async route => { await new Promise<void>(resolve => page.once("close", () => resolve())); await route.abort().catch(() => {}); });
  await page.route("**/api/v1/activities/run-*", async route => { await new Promise<void>(resolve => page.once("close", () => resolve())); await route.abort().catch(() => {}); });
}
async function withinViewport(locator: import("@playwright/test").Locator, height: number) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height);
}

test("touch day details and delayed nested activity remain dismissible", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await fixtures(page);
  await page.goto(`/dashboard/calendar?date=${date}`);
  const day = page.locator(`#calendar-day-${date}`);
  await expect(day).toBeVisible();
  const month = await page.getByLabel("Choose month and year").inputValue();
  for (let i = 0; i < 2; i++) {
    await day.scrollIntoViewIfNeeded();
    const originalScroll = await page.evaluate(() => scrollY);
    await day.tap();
    const modal = page.getByRole("dialog", { name: /^Day details/ });
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "View activity: Synthetic 5K" }).tap();
    const detail = page.getByRole("dialog", { name: /^Day details/ });
    const back = detail.getByRole("button", { name: "Back to day details" });
    await expect(detail.getByText("Loading activity details…")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await withinViewport(back, 844);
    await back.tap();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Close details" }).tap();
    await expect(modal).toHaveCount(0);
    expect(await page.evaluate(() => ({ overflow: document.body.style.overflow, inert: document.querySelectorAll("[inert]").length, dialog: document.querySelectorAll("dialog[open], [role=dialog]").length }))).toEqual({ overflow: "", inert: 0, dialog: 0 });
    await expect(day).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(originalScroll);
    expect(await page.getByLabel("Choose month and year").inputValue()).toBe(month);
    expect(page.url()).toContain(`date=${date}`);
  }
  const direct = page.getByRole("button", { name: "Open activity: Synthetic 5K" });
  await direct.tap();
  const directDetail = page.getByRole("dialog", { name: /^Day details/ });
  await withinViewport(directDetail.getByRole("button", { name: "Back to day details" }), 844);
  const client = await context.newCDPSession(page);
  await client.send("Page.setWebLifecycleState", { state: "frozen" });
  await client.send("Page.setWebLifecycleState", { state: "active" });
  await directDetail.getByRole("button", { name: "Back to day details" }).tap();
  await directDetail.getByRole("button", { name: "Close details" }).tap();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  const before = await page.evaluate(() => scrollY);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 280, y: 700 }] });
  for (const y of [600, 500, 400, 300]) await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 280, y }] });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
  // Let the touch gesture finish its inertial scroll before the navigation tap.
  await page.waitForTimeout(1500);
  await client.detach();
  const mobileNav = page.locator(".shared-mobile-nav");
  if (await mobileNav.isVisible()) {
    await mobileNav.getByRole("link", { name: "Home", exact: true }).tap();
  } else {
    await page.getByRole("button", { name: "Open navigation" }).tap();
    await page.getByRole("dialog").getByRole("link", { name: "Home", exact: true }).tap();
  }
  await page.waitForURL("**/dashboard");
  await context.close();
});

test("desktop day dialog has a visible close and direct activity back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fixtures(page);
  await page.goto(`/dashboard/calendar?date=${date}`);
  await page.locator(`#calendar-day-${date}`).click();
  const dialog = page.getByRole("dialog", { name: /^Day details/ });
  await expect(dialog).toBeVisible();
  await withinViewport(dialog.getByRole("button", { name: "Close details" }), 900);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const pane = page.getByRole("complementary", { name: "Selected day" });
  if (await page.locator(".shared-dashboard-theme").count()) {
    await expect(pane).toHaveCount(0);
    await page.getByRole("button", { name: "Open activity: Synthetic 5K" }).click();
  } else {
    await pane.getByRole("button", { name: "View activity: Synthetic 5K" }).click();
  }
  const detail = page.getByRole("dialog", { name: /^Day details/ });
  await withinViewport(detail.getByRole("button", { name: "Back to day details" }), 900);
  await detail.getByRole("button", { name: "Back to day details" }).click();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

test("activity error stays dismissible and returns to the day", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtures(page);
  await page.route("**/api/v1/activities/run-*", route => route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE", message: "Fixture unavailable" } } }));
  await page.goto(`/dashboard/calendar?date=${date}`);
  await page.locator(`#calendar-day-${date}`).click();
  const day = page.getByRole("dialog", { name: /^Day details/ });
  await day.getByRole("button", { name: "View activity: Synthetic 5K" }).click();
  const activity = page.getByRole("dialog", { name: /^Day details/ });
  await expect(activity.getByRole("alert")).toBeVisible();
  await withinViewport(activity.getByRole("button", { name: "Back to day details" }), 844);
  await activity.getByRole("button", { name: "Back to day details" }).click();
  await expect(day).toBeVisible();
  await day.getByRole("button", { name: "Close details" }).click();
  await expect(day).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});
