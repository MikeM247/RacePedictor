import test from "node:test";
import assert from "node:assert/strict";
import { calculateCalendarTotals, periodProgress } from "../lib/calendar-totals.ts";
import type { CalendarActivityView, CalendarSessionView } from "../lib/coaching-ui-state.ts";

function session(id: string, effectiveDate: string, overrides: Partial<CalendarSessionView> = {}): CalendarSessionView {
  return {
    id, title: "Easy run", kind: "run", purpose: "Build consistency", prescription: "Easy effort", cautions: [],
    durationMinutes: 40, distanceMeters: 6000, scheduledDate: effectiveDate, prescribedDate: effectiveDate,
    effectiveDate, originalDate: effectiveDate, status: "upcoming", revision: 1, warnings: [],
    original: { id, title: "Easy run", kind: "run", purpose: "Build consistency", prescription: "Easy effort", cautions: [], durationMinutes: 40, distanceMeters: 6000, scheduledDate: effectiveDate },
    amendments: [], ...overrides,
  };
}

function activity(id: string, localDate: string, overrides: Partial<CalendarActivityView> = {}): CalendarActivityView {
  return {
    id, localDate, title: "Morning run", sport: "run", distanceMeters: 5000, elapsedTimeSeconds: 1800,
    averagePaceSecondsPerKm: 360, elevationGainMeters: 0, calories: null, ...overrides,
  };
}

const available = { planReadStatus: "active" as const, scheduleReadStatus: "effective" as const, activitiesReadStatus: "available" as const };

test("weekly totals cover boundary dates, deduplicate identities and exclude skipped/rest sessions", () => {
  const totals = calculateCalendarTotals({
    from: "2026-10-26", to: "2026-11-01",
    sessions: [session("mon", "2026-10-26"), session("skip", "2026-10-27", { status: "skipped" }), session("rest", "2026-10-28", { kind: "rest" }), session("next", "2026-11-02")],
    activities: [activity("run-a", "2026-10-26"), activity("run-a", "2026-10-26", { distanceMeters: 999 }), activity("run-b", "2026-11-01", { sport: "trail_run", distanceMeters: 8000 }), activity("ride", "2026-10-29", { sport: "ride" })],
    ...available,
  });
  assert.deepEqual(totals.recorded, { distanceMeters: 13000, durationSeconds: 3600, activityCount: 2, complete: true, missingRecordCount: 0 });
  assert.deepEqual(totals.planned, { distanceMeters: 6000, durationSeconds: 2400, sessionCount: 1, complete: true, missingRecordCount: 0 });
});

test("monthly totals are calculated independently over only dates within the month", () => {
  const sessions = [session("before", "2026-10-31"), session("inside", "2026-11-01"), session("last", "2026-11-30"), session("after", "2026-12-01")];
  const activities = [activity("before", "2026-10-31"), activity("inside", "2026-11-01"), activity("last", "2026-11-30"), activity("after", "2026-12-01")];
  const totals = calculateCalendarTotals({ from: "2026-11-01", to: "2026-11-30", sessions, activities, ...available });
  assert.equal(totals.recorded.activityCount, 2);
  assert.equal(totals.recorded.distanceMeters, 10000);
  assert.equal(totals.planned.sessionCount, 2);
});

test("failed reads, no plan and approved-source fallback remain distinguishable", () => {
  const failedActivities = calculateCalendarTotals({ from: "2026-11-01", to: "2026-11-07", sessions: [], activities: [], ...available, activitiesReadStatus: "unavailable" });
  assert.equal(failedActivities.recorded.complete, false);
  const noPlan = calculateCalendarTotals({ from: "2026-11-01", to: "2026-11-07", sessions: [], activities: [], ...available, planReadStatus: "none" });
  assert.equal(noPlan.planned.complete, false);
  const fallback = calculateCalendarTotals({ from: "2026-11-01", to: "2026-11-07", sessions: [session("fallback", "2026-11-01")], activities: [], ...available, scheduleReadStatus: "approved_fallback" });
  assert.equal(fallback.planned.complete, false);
});

test("three of five on a rest day, duplicate identifiers, extra work and partial coverage", () => {
  const days = Array.from({ length: 7 }, (_, index) => "2026-11-0" + (index + 2));
  const sessions = [0, 1, 2, 4, 6].map(i => session(String(i), days[i], { completion: { id: "match" + i, activityId: String(i) } }));
  const runs = [0, 1, 2, 4].map(i => activity(String(i), days[i], { elevationGainMeters: i * 10 }));
  const result = periodProgress(days[0], days[6], days[3],
    [...sessions, sessions[0], session("rest", days[3], { kind: "rest" }), session("skip", days[3], { status: "skipped" })],
    [...runs, runs[1], activity("extra", days[3])]);
  assert.equal(result.planned.count, 5);
  assert.deepEqual(result.due, { count: 3, minutes: 120, meters: 18000 });
  assert.deepEqual(result.matched, { count: 3, minutes: 90, meters: 15000, ascent: 30, coverage: 2 });
  assert.equal(result.extra.count, 1);
  assert.equal(result.recorded.count, 4);
});

test("a missed run stays unmatched, unknown distance and elevation stay unavailable", () => {
  const date = "2026-11-02";
  const result = periodProgress(date, "2026-11-08", date, [session("run", date, { distanceMeters: undefined })], [activity("extra", date)]);
  assert.equal(result.due.meters, null);
  assert.equal(result.due.count, 1);
  assert.equal(result.matched.count, 0);
  assert.equal(result.extra.coverage, 0);
});

test("leap month ignores adjacent week days and counts due matches independently of future runs", () => {
  const dates = ["2028-01-31", "2028-02-01", "2028-02-29", "2028-03-01"];
  const runs = dates.map(date => session(date, date, { completion: { id: "link-" + date, activityId: date } }));
  const actuals = dates.map(date => activity(date, date, { elevationGainMeters: 15 }));
  const read = (today: string) => periodProgress("2028-02-01", "2028-02-29", today,
    [...runs, runs[1]], [...actuals, actuals[1], activity("extra", dates[1])]);
  const future = read(dates[0]);
  assert.equal(future.due.count, 0);
  assert.equal(future.matched.count, 0);
  const current = read("2028-02-15");
  assert.deepEqual(current.planned, { count: 2, meters: 12000, minutes: 80 });
  assert.equal(current.due.count, 1);
  assert.equal(current.matched.count, 1);
  assert.equal(current.extra.count, 1);
  assert.equal(current.recorded.coverage, 1);
  assert.equal(current.recorded.count, 2);
  const past = read(dates[3]);
  assert.equal(past.due.count, 2);
  assert.equal(past.matched.count, 2);
  assert.equal(past.recorded.ascent, 30);
  assert.equal(past.extra.coverage, 0);
});
