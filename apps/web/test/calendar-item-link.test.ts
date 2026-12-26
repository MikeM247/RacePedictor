import test from "node:test";
import assert from "node:assert/strict";
import { calendarItemHref, coachItemHref, validCalendarDate } from "../lib/calendar-item-link.ts";
import { safeRecoveryPath } from "../lib/recovery-context.ts";

test("Calendar uses typed record links and rejects invalid dates", () => {
  assert.equal(calendarItemHref({ type: "activity", id: "run-1" }, { date: "2026-12-25" }), "/dashboard/calendar?activityId=run-1&date=2026-12-25");
  assert.equal(calendarItemHref({ type: "session", id: "session-1" }, { date: "2026-12-26" }), "/dashboard/calendar?plannedSessionId=session-1&date=2026-12-26");
  assert.equal(calendarItemHref({ type: "session", id: "session-1", planId: "plan-1" }), "/dashboard/calendar?plannedSessionId=session-1&planId=plan-1");
  assert.equal(validCalendarDate("2026-02-30"), false);
  assert.equal(validCalendarDate("2026-02-28"), true);
  assert.equal(safeRecoveryPath("/dashboard/activities?activityId=run-1&token=private"), "/dashboard/calendar?activityId=run-1&view=history");
  assert.equal(new URL(coachItemHref({ type: "session", id: "session-1" }, "/dashboard/calendar?plannedSessionId=session-1"), "https://example.invalid").searchParams.get("recordId"), "session-1");
});


test("session locator only exposes the effective date of an exact owner-scoped active-plan ID", async () => {
  const { handleCloudCalendarSessionLocation } = await import("../lib/server/cloud-read-handlers.ts");
  const { buildActorContext } = await import("../../../packages/core/src/contracts/auth.ts");
  const actor = buildActorContext({ userId: "owner", activeAthleteId: "athlete", permittedAthleteIds: ["athlete"], credentialKind: "session", requestId: "locator" });
  const composition = {
    coaching: { getActivePlan: async (scope: any) => { assert.equal(scope.athleteId, "athlete"); return { id: "active-plan", startsOn: "2026-12-01", endsOn: "2027-01-31" }; } },
    calendarSessions: { listActiveCalendar: async (scope: any, range: any) => { assert.equal(scope.athleteId, "athlete"); assert.equal(range.to, "2027-01-31"); return [{ id: "moved", effectiveDate: "2027-01-02" }]; } },
  };
  const security = { mode: "authenticated" as const, actor };
  const read = () => composition as unknown as ReturnType<typeof import("../lib/server/cloud-read-composition.ts").getCloudReadComposition>;
  const result = await handleCloudCalendarSessionLocation(security, "moved", read);
  assert.deepEqual(await result.json(), { data: { id: "moved", date: "2027-01-02" } });
  await assert.rejects(handleCloudCalendarSessionLocation(security, "foreign", read), { status: 404 });
  await assert.rejects(handleCloudCalendarSessionLocation(security, "moved", read, "previous-plan"), { status: 404 });
  await assert.rejects(handleCloudCalendarSessionLocation(security, "!invalid", read), { status: 404 });
});
