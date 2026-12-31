import { expect, test } from "@playwright/test";
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const run = { id: "run-1", athleteId: "e2e_athlete", title: "Synthetic 5K", sport: "run", localDate: date, occurredAt: `${date}T05:00:00.000Z`, localOccurredAt: null, distanceM: 5000, elapsedTimeS: 1800, avgPaceSecPerKm: 360, elevationGainM: 40, hrAvailable: false, cadenceAvailable: false };
const planned = { id: "planned-1", kind: "run", scheduledDate: date, prescribedDate: date, originalDate: date, effectiveDate: date, startTime: "07:00", title: "Synthetic planned run", purpose: "Easy day", prescription: "Run easily.", durationMinutes: 40, distanceMeters: 6000, cautions: [], status: "upcoming", revision: 1, warnings: [], original: { id: "planned-1", kind: "run", scheduledDate: date, title: "Synthetic planned run", purpose: "Easy day", prescription: "Run easily.", durationMinutes: 40, distanceMeters: 6000, cautions: [] }, amendments: [] };
for (const width of [390, 1440]) test(`Calendar keeps both activity paths in one dialog at ${width}`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 500, isMobile: width < 500 }); const page = await context.newPage();
  await page.route("**/api/v1/coaching/calendar?**", r => { const q = new URL(r.request().url()).searchParams; return r.fulfill({ json: { data: { from: q.get("from"), to: q.get("to"), timezone: "Africa/Johannesburg", sessions: [planned], historicalSessions: [], activities: [run], activitiesReadStatus: "available", planReadStatus: "active", scheduleReadStatus: "effective" } } }); });
  await page.route("**/api/v1/activities/run-1", r => r.fulfill({ json: { data: { activity: { ...run, sourceType: "manual", endedAt: `${date}T05:30:00.000Z`, elevationLossM: 20, dedupeHash: "a".repeat(64), createdAt: `${date}T06:00:00.000Z`, splits: [], routeSignature: null } } } }));
  const activate = (locator: import("@playwright/test").Locator) => width < 500 ? locator.tap() : locator.click();
  await page.goto(`/dashboard/calendar?date=${date}`); const cell = page.locator(`#calendar-day-${date}`); await expect(cell).toBeVisible(); if (await page.locator(".shared-dashboard-theme").count()) { await expect(page.locator(".calendar-selected-day")).toHaveCount(0); const last = page.locator(".coaching-content--calendar > section:visible").last(); await expect(last).toHaveClass(/calendar-month-summary-option-08/); } await cell.scrollIntoViewIfNeeded(); const y = await page.evaluate(() => scrollY);
  await activate(cell); const dialog = page.getByRole("dialog", { name: /^Day details/ }); await expect(dialog).toContainText("Synthetic planned run"); const close = dialog.getByRole("button", { name: "Close details" }); const [closeBox,dialogBox] = await Promise.all([close.boundingBox(),dialog.boundingBox()]); expect(closeBox!.width).toBeGreaterThanOrEqual(44); expect(closeBox!.x).toBeGreaterThan(dialogBox!.x + dialogBox!.width / 2);
  await activate(dialog.getByRole("button", { name: "View activity: Synthetic 5K" })); await expect(dialog).toContainText("Run at a glance"); await expect(page.getByRole("dialog")).toHaveCount(1); expect(new URL(page.url()).pathname).toBe("/dashboard/calendar"); await activate(dialog.getByRole("button", { name: "Back to day details" })); await expect(dialog).toContainText("Synthetic planned run"); await activate(close); await expect(dialog).toHaveCount(0); expect(await page.evaluate(() => scrollY)).toBe(y); await expect(cell).toBeFocused();
  const direct = page.getByRole("button", { name: "Open activity: Synthetic 5K" }); await activate(direct); const same = page.getByRole("dialog", { name: /^Day details/ }); await expect(same).toContainText("Run at a glance"); expect(new URL(page.url()).pathname).toBe("/dashboard/calendar"); await activate(same.getByRole("button", { name: "Back to day details" })); await expect(same).toContainText("Synthetic planned run"); await activate(same.getByRole("button", { name: "Close details" })); await expect(direct).toBeFocused(); expect(await page.evaluate(() => ({ overflow: document.body.style.overflow, inert: document.querySelectorAll('[inert]').length }))).toEqual({ overflow: "", inert: 0 }); await context.close();
});

for (const width of [390, 1440]) test(`Calendar activity elevation comparisons at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const samples = ["history", "limited", "empty", "zero", "unknown", "high", "offline"];
  let sample = samples[0];
  await page.route("**/api/v1/coaching/calendar?**", route => {
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { data: {
      from: q.get("from"), to: q.get("to"), timezone: "Africa/Johannesburg", sessions: [],
      activities: [run], historicalSessions: [], activitiesReadStatus: "available",
      planReadStatus: "active", scheduleReadStatus: "effective",
    } } });
  });
  await page.route("**/api/v1/activities/run-1", route => {
    const elevationHistory = [1,3,6,12].map((months, index) => {
      if (sample === "empty" || (sample === "limited" && !index)) return { months, count: 0, average: null };
      if (sample === "limited") return { months, count: 2, average: 9.6 };
      return { months, count: [6,19,41,86][index], average: [8.4,11.8,10.5,9.2][index] };
    });
    return route.fulfill({ json: { data: { activity: {
      ...run, distanceM: 8000, sourceType: ["zero", "unknown"].includes(sample) ? "gpx" : "strava",
      ...(sample === "zero" ? { verifiedZeroGain: true } : {}),
      elevationGainM: ["zero","unknown"].includes(sample) ? 0 : sample === "high" ? 240 : 84,
      elevationHistory: sample === "offline" ? null : elevationHistory,
      endedAt: `${date}T05:30:00.000Z`, elevationLossM: 20, dedupeHash: "a".repeat(64),
      createdAt: `${date}T06:00:00.000Z`, splits: [], routeSignature: null,
    } } } });
  });
  for (sample of samples) {
    await page.goto(`/dashboard/calendar?date=${date}&activityId=run-1`);
    const panel = page.getByRole("region", { name: "Elevation gain per kilometre" });
    await expect(panel.locator("figure")).toHaveCount(4);
    await expect(panel.locator('svg path[stroke="#ffd17a"]')).toHaveCount(4);
    await expect(panel.locator('svg g[fill="#c2acff"]')).toHaveCount(sample === "unknown" ? 0 : 4);
    await expect(panel.locator('svg circle[fill="#71e2ff"]')).toHaveCount(
      ["empty","offline"].includes(sample) ? 0 : sample === "limited" ? 3 : 4);
    if (sample === "history") {
      await expect(panel).toContainText("2.1 mtr/km hillier");
      await expect(panel).toContainText("1.3 mtr/km flatter");
      await expect(panel).toContainText("Same as average");
    }
    if (sample === "high") await expect(panel.locator("svg").getByText("30", { exact: true })).toHaveCount(4);
    if (sample === "unknown") await expect(panel.getByText("Gain unavailable")).toHaveCount(4);
    if (sample === "empty") await expect(panel).toContainText("Insufficient history");
    if (sample === "offline") await expect(panel).toContainText("History unavailable");
    if (sample === "zero") await expect(panel.locator("svg").getByText("0.0", { exact: true })).toHaveCount(4);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.screenshot({ path: info.outputPath(`${sample}-${width}.png`) });
    await panel.locator("summary").press("Enter");
    await expect(panel.getByText(/divide total elevation gain/)).toBeVisible();
  }
});
