import { expect, test, type Page } from "@playwright/test";
import { fixtureCalendarSession, fixturePlan } from "./coaching-fixtures.ts";

const date = "2026-12-24";
const movedDate = "2027-01-02";
const now = "2026-12-26T08:00:00.000Z";
const run = { id: "actual-run", athleteId: "e2e_athlete", title: "Synthetic recorded 5K", sport: "run", localDate: date, occurredAt: `${date}T05:00:00.000Z`, localOccurredAt: null, distanceM: 5100, elapsedTimeS: 1800, avgPaceSecPerKm: 353, elevationGainM: 40, hrAvailable: false, cadenceAvailable: false };
const unmatched = { ...run, id: "unmatched-run", title: "Unmatched recorded run", distanceM: 3000 };
const matched = fixtureCalendarSession({ id: "matched-plan", title: "Synthetic prescribed 6K", scheduledDate: date, effectiveDate: date, prescribedDate: date, originalDate: date, distanceMeters: 6000, completion: { id: "link-1", activityId: run.id } });
const next = fixtureCalendarSession({ id: "next-plan", title: "Moved prescribed 8K", scheduledDate: movedDate, effectiveDate: movedDate, prescribedDate: "2026-12-31", originalDate: "2026-12-31", distanceMeters: 8000, revision: 3 });
const plan = fixturePlan({ id: "current-plan", startsOn: "2026-12-01", endsOn: "2027-01-31" });

async function fixture(page: Page) {
  const writes: string[] = [];
  page.on("request", request => { if (request.url().includes("/api/v1/") && ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) writes.push(request.method() + " " + new URL(request.url()).pathname); });
  await page.clock.setFixedTime(new Date(now));
  const reply = (data: unknown) => ({ json: { data } });
  await page.route("**/api/v1/auth/session", route => route.fulfill(reply({ authenticated: true, actor: { userId: "owner_test", activeAthleteId: "e2e_athlete", credentialKind: "session" }, reason: null })));
  await page.route("**/api/v1/coaching/calendar?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get("from")!, to = params.get("to")!;
    return route.fulfill(reply({ from, to, planId: plan.id, timezone: "Africa/Johannesburg", sessions: [matched, next].filter(item => item.effectiveDate >= from && item.effectiveDate <= to), historicalSessions: [], activities: [run, unmatched].filter(item => item.localDate >= from && item.localDate <= to), activitiesReadStatus: "available", planReadStatus: "active", scheduleReadStatus: "effective" }));
  });
  await page.route("**/api/v1/coaching/calendar/sessions/*", route => new URL(route.request().url()).pathname.endsWith("/next-plan") ? route.fulfill(reply({ id: next.id, date: movedDate })) : route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Planned session not found" } } }));
  await page.route("**/api/v1/coaching/plans/active", route => route.fulfill(reply(plan)));
  await page.route("**/api/v1/coaching/calendar/registrations", route => route.fulfill(reply({ items: [] })));
  await page.route("**/api/v1/activities**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/activities") {
      const search = url.searchParams.get("search") ?? "";
      if (search === "none") return route.fulfill(reply({ items: [] }));
      return route.fulfill(reply({ items: url.searchParams.has("cursor") ? [unmatched] : [run], ...(url.searchParams.has("cursor") ? {} : { nextCursor: "second-page" }) }));
    }
    const activity = [run, unmatched].find(item => url.pathname.endsWith("/" + item.id));
    if (activity) return route.fulfill(reply({ activity: { ...activity, sourceType: "manual", endedAt: `${date}T05:30:00.000Z`, elevationLossM: 20, dedupeHash: "a".repeat(64), createdAt: `${date}T06:00:00.000Z`, splits: [], routeSignature: null } }));
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Activity not found" } } });
  });
  await page.route("**/api/v1/dashboard/training-summary", route => route.fulfill(reply({ timezone: "Africa/Johannesburg", lastRun: { status: "ready", item: { id: run.id, title: run.title, date, detail: "5.1 km" } }, nextSession: { status: "ready", item: { id: next.id, planId: plan.id, title: next.title, date: movedDate, detail: "8 km" } } })));
  await page.route("**/api/v1/coaching/chat/conversation", route => route.fulfill(reply({ generation: 1, sequence: 0, messages: [], hasOlder: false, oldestSequence: null, currentTurn: null })));
  await page.route("**/api/v1/coaching/chat/history", route => route.fulfill(reply({ items: [], nextBefore: null })));
  const nextContext = { id: next.id, planId: plan.id, date: movedDate, title: next.title, kind: "run", status: "upcoming", revision: 3, purpose: "Base", prescription: "Run easy", durationMinutes: 45, distanceMeters: 8000, startTime: null, cautions: [], warnings: [] };
  await page.route("**/api/v1/coaching/chat/context?**", route => {
    const q = new URL(route.request().url()).searchParams;
    const id = q.get("recordId"), type = q.get("recordType");
    if (id !== run.id && id !== unmatched.id && id !== next.id && id !== matched.id) return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Selected training record is unavailable" } } });
    const actual = [run, unmatched].find(item => item.id === id);
    const selectedSession = type === "session" ? { ...nextContext, id, title: id === matched.id ? matched.title : next.title, date: id === matched.id ? date : movedDate } : undefined;
    return route.fulfill(reply({ localDate: "2026-12-26", timezone: "Africa/Johannesburg", fingerprint: "a".repeat(64), suggestedTopic: "general", selectedTopic: q.get("topic"), opening: { kind: type === "activity" ? "reflect" : "prepare", text: "Exact selected record" }, sources: { goal: "missing", plan: "available", activity: "available", schedule: "available", wellbeing: "missing" }, goal: null, plan: { id: plan.id, version: 1, approvalHash: "a".repeat(64) }, todaySchedule: { kind: "unscheduled", message: "No today session" }, latestActivity: actual ? { id: actual.id, title: actual.title, sport: actual.sport, occurredAt: actual.occurredAt, localDate: date, distanceM: actual.distanceM, elapsedTimeS: actual.elapsedTimeS, avgPaceSecPerKm: actual.avgPaceSecPerKm, elevationGainM: actual.elevationGainM, revision: 1, review: null } : null, nextSession: nextContext, selectedSession, recentActivities: [], wellbeing: null, actions: [], selectedRecord: { type, id }, ambiguousSessionIds: [], ambiguousSessions: [], canSend: true }));
  });
  return writes;
}

for (const width of [1440, 390]) test(`Calendar-first Home and contextual Coach at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const writes = await fixture(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Training", exact: true })).toHaveCount(0);
  await page.locator("#home-last-action").click();
  await expect(page).toHaveURL(/\/dashboard\/calendar\?.*activityId=actual-run/);
  const detail = page.locator(".coach-dialog--calendar-detail");
  await expect(detail.getByText("Run at a glance")).toBeVisible();
  await expect(detail.getByText("Synthetic prescribed 6K", { exact: true }).first()).toBeVisible();
  await detail.getByRole("link", { name: "Ask AI Coach about this recorded activity" }).click();
  await expect(page).toHaveURL(/recordId=actual-run/);
  await expect(page.getByText("Exact selected record")).toBeVisible();
  await expect(page.getByRole("link", { name: "Return to Calendar item" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Return to Calendar item" }).first().click();
  await expect(detail.getByText("Run at a glance")).toBeVisible();
  await detail.getByRole("button", { name: "Close details" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
  await expect(page.locator("#home-next-action")).toBeVisible();
  await page.locator("#home-next-action").click();
  await expect(page).toHaveURL(/plannedSessionId=next-plan.*planId=current-plan/);
  await expect(detail.getByText("Moved prescribed 8K", { exact: true }).first()).toBeVisible();
  await detail.getByRole("link", { name: "Ask AI Coach about this planned session" }).click();
  await expect(page).toHaveURL(/recordId=next-plan.*planId=current-plan/);
  await expect(page.getByText("Exact selected record")).toBeVisible();
  expect(writes).toEqual([]);
});

test("legacy URLs, history filtering, unmatched and moved items share one Calendar detail", async ({ page }) => {
  const writes = await fixture(page);
  await page.goto("/dashboard/activities");
  await expect(page).toHaveURL(/\/dashboard\/calendar\?view=history/);
  const history = page.locator(".calendar-history-view");
  await history.locator(".activity-filter-disclosure summary").click();
  await history.getByLabel("Search activities").fill("Recorded");
  await history.getByRole("button", { name: "Apply filters" }).click();
  await history.getByRole("button", { name: "Load more activities" }).click();
  const row = history.getByRole("button", { name: /Unmatched recorded run/ });
  await row.click();
  const dialog = page.locator(".coach-dialog--calendar-detail");
  await expect(dialog.getByText("Run at a glance")).toBeVisible();
  await expect(dialog.getByText("No confirmed planned-session match in the active plan. Recorded metrics remain separate.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close details" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(history.getByLabel("Search activities")).toHaveValue("Recorded");
  await page.goto("/dashboard/calendar?date=2026-12-01&session=next-plan");
  await expect(dialog.getByText("Moved prescribed 8K", { exact: true }).first()).toBeVisible();
  await expect(page).toHaveURL(/plannedSessionId=next-plan/);
  await page.goto("/dashboard/activities?activityId=foreign-run");
  await expect(dialog.getByRole("alert")).toContainText("This activity is no longer available");
  await page.goto("/dashboard/calendar?date=2027-01-02&plannedSessionId=next-plan&planId=previous-plan");
  await expect(dialog.getByRole("alert")).toContainText("different approved plan");
  await page.goto("/dashboard/calendar?date=2026-12-01&plannedSessionId=foreign-plan");
  await expect(dialog.getByRole("alert")).toContainText("no longer available");
  expect(writes).toEqual([]);
});
