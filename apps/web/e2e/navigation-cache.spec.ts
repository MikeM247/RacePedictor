import { expect, test, type Page } from "@playwright/test";
import { fixtureCalendarSession } from "./coaching-fixtures.ts";
import { milestoneHomeImages, milestoneHomeTimeline, milestoneHomeTraining } from "./milestone-home-fixture.ts";

const now = new Date("2026-10-30T12:00:00Z");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(page: Page) {
  const reads = { goal: 0, training: 0, calendar: 0, sync: 0 };
  const flags = { fail: false, synced: false, slow: "" };
  await page.clock.setFixedTime(now);
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    const delayed = async (data: unknown, delay = 350) => {
      const fail = flags.fail;
      await wait(delay);
      return fail ? route.fulfill({ status: 503, json: {} }) : reply(data);
    };
    switch (url.pathname.split("/api/v1/")[1]) {
      case "coaching/milestones":
        reads.goal++;
        return delayed(milestoneHomeTimeline);
      case "coaching/milestones/reviews": return reply({ candidates: [] });
      case "coaching/milestone-images": return reply(milestoneHomeImages);
      case "dashboard/appearance": return reply({ heroImageUrl: "/road-to-comrades-v2.webp" });
      case "dashboard/training-summary": {
        reads.training++;
        const data = structuredClone(milestoneHomeTraining);
        if (flags.synced && data.lastRun.status === "ready") data.lastRun.item.title = "Updated activity";
        return delayed(data);
      }
      case "coaching/calendar": {
        reads.calendar++;
        const from = url.searchParams.get("from")!;
        const to = url.searchParams.get("to")!;
        const date = new Date(new Date(from).getTime() + 14 * 86400000).toISOString().slice(0, 10);
        const month = date.slice(0, 7);
        const session = fixtureCalendarSession({
          title: (flags.synced ? "Updated " : "Original ") + month, id: month,
          scheduledDate: date, originalDate: date, prescribedDate: date, effectiveDate: date,
        });
        return delayed({ from, to, timezone: "Africa/Johannesburg", sessions: [session],
          historicalSessions: [], activities: [], activitiesReadStatus: "available",
          planReadStatus: "active", scheduleReadStatus: "effective" }, flags.slow === month ? 1600 : 350);
      }
      case "coaching/plans/active": return reply({ startsOn: "2026-01-01", endsOn: "2027-12-31" });
      case "coaching/today": return reply({ stale: { isStale: false } });
      case "providers/strava/status": return reply({ connection: { displayStatus: "connected" } });
      case "providers/strava/sync-latest":
        if (route.request().method() === "POST") { reads.sync++; flags.synced = true; }
        return reply({ job: flags.synced ? { jobId: "fixture", status: "completed", result: { added: 1 } } : null });
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.goto("/");
  await expect(page.locator("#next-goal")).toContainText("Oldies");
  await expect(page.locator(".training-summary--last")).toContainText("Morning run");
  return { reads, flags };
}

for (const width of [390, 1440]) {
  test.describe(`warm dashboard at ${width}`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
    test("retains populated Home and selected month across links, history, errors and Sync", async ({ page }) => {
      const { reads, flags } = await setup(page);
      const initial = { ...reads };
      const go = async (path: string) => {
        const link = page.locator(`a[href="${path}"]:visible`).first();
        if (!await link.count()) await page.getByRole("button", { name: "Open navigation" }).click();
        if (width === 390) await link.tap(); else await link.click();
      };
      const grid = page.locator(".calendar-weeks");
      const picker = page.getByLabel("Choose month and year");
      const day = page.locator("#calendar-day-2026-10-14");
      const home = "/dashboard", calendar = home + "/calendar";
      await go(calendar);
      await expect(grid).toContainText("Original 2026-10");
      await day.click();
      await page.getByRole("button", { name: "Close details" }).click();
      await expect(day).toBeFocused();
      const loading: string[] = [];
      await page.exposeFunction("sawPlaceholder", (label: string) => loading.push(label));
      await page.evaluate(() => {
        new MutationObserver(() => {
          const text = document.body.textContent ?? "";
          if (/Loading your goal|Loading the approved schedule/.test(text)) {
            (window as unknown as { sawPlaceholder: (path: string) => void }).sawPlaceholder(location.pathname);
          }
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      await go(home);
      await expect(page.locator("#next-goal")).toContainText("Oldies");
      await go(calendar);
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await page.goBack();
      await expect(page.locator("#next-goal")).toContainText("Oldies");
      await page.goForward();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(grid).toContainText("Original 2026-10");
      expect(reads).toEqual({ goal: initial.goal, training: initial.training, calendar: 1, sync: 0 });

      flags.fail = true;
      await page.clock.setFixedTime(new Date(now.getTime() + 65_000));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByText(/Showing the previous schedule/)).toBeVisible();
      await expect(grid).toContainText("Original 2026-10");
      await go(home);
      await expect.poll(() => reads.training).toBe(initial.training + 1);
      await expect(page.getByRole("button", { name: "Reload milestones" })).toBeVisible();
      await expect(page.locator("#next-goal")).toContainText("Oldies");
      await expect(page.locator(".training-summary--last")).toContainText("Morning run");

      flags.fail = false;
      await page.getByRole("button", { name: "Sync", exact: true }).click();
      await expect(page.getByRole("dialog")).toContainText("Sync complete");
      await page.getByRole("button", { name: "Close sync dialog" }).click();
      await expect(page.locator(".training-summary--last")).toContainText("Updated activity");
      await go(calendar);
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(grid).toContainText("Updated 2026-10");
      expect(reads).toEqual({ goal: initial.goal + 2, training: initial.training + 2, calendar: 3, sync: 1 });
      expect(loading).toEqual([]);
      await picker.selectOption("2027-10");
      await expect(grid).toContainText("Updated 2027-10");
      await go(home);
      await expect(page.locator("#next-goal")).toContainText("Oldies");
      await go(calendar);
      await expect(picker).toHaveValue("2027-10");
      await expect(grid).toContainText("Updated 2027-10");
      await page.getByRole("button", { name: "Today" }).click();
      await expect(grid).toContainText("Updated 2026-10");
      expect(reads.calendar).toBe(4);
      flags.slow = "2026-11";
      await page.getByRole("button", { name: "Next month" }).click();
      await expect.poll(() => reads.calendar).toBe(5);
      await page.getByRole("button", { name: "Previous month" }).click();
      await expect(grid).toContainText("Updated 2026-10");
      await wait(1700);
      await expect(grid).toContainText("Updated 2026-10");
      expect(reads.calendar).toBe(5);
    });
  });
}
