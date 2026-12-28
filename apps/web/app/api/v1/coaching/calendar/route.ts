import { athleteScopeFor } from "../../../../../../../packages/core/src/contracts/auth.ts";
import { ApiHttpError, success } from "../../../../../lib/server/api-response.ts";
import { saveCalendarPurpose } from "../../../../../lib/server/week-purposes.ts";
import { calendarPurposeEditSchema, calendarQueryRequestSchema, calendarRouteDataSchema } from "../../../../../../../packages/core/src/contracts/coaching.ts";
import { withSensitiveRoute } from "../../_security.ts";
import { withCoachingService } from "../_shared.ts";
import { handleCloudCalendar } from "../../../../../lib/server/cloud-read-handlers.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function getCalendar(request: Request) {
  const params = new URL(request.url).searchParams;
  return withCoachingService((service) => {
    const { from, to } = calendarQueryRequestSchema.parse({
      from: params.get("from"),
      to: params.get("to"),
    });
    const activePlan = service.getActivePlan();
    const sessions = service.listActiveCalendar()
      .filter((session) => session.effectiveDate >= from && session.effectiveDate <= to);
    const timezone = activePlan?.timezone ?? service.loadProfile()?.timezone ?? "Africa/Johannesburg";
    const activities = service.listCalendarActivities({ from: shiftDate(from, -1), to: shiftDate(to, 1) })
      .map((activity) => ({
        ...activity,
        localDate: localDateForCalendar(activity.occurredAt, timezone),
      }))
      .filter((activity) => activity.localDate >= from && activity.localDate <= to);
    return calendarRouteDataSchema.parse({ from, to, ...(activePlan?.id ? { planId: activePlan.id, planVersion: activePlan.version, monthContext: { startsOn: activePlan.startsOn, endsOn: activePlan.endsOn, editable: false, purposes: [] }, weekPurposes: activePlan.weeklyStructure.map(({weekStartsOn: monday, focus}) => ({ monday, focus, purpose: null, revision: 0, editable: false })) } : {}), sessions, historicalSessions: [], activities, activitiesReadStatus: "available", timezone, planReadStatus: activePlan ? "active" : "none", scheduleReadStatus: "effective" });
  });
}

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function localDateForCalendar(occurredAt: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(occurredAt));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export const GET = withSensitiveRoute(
  (security, request) => security.mode === "authenticated"
    ? handleCloudCalendar(security, request)
    : getCalendar(request),
  { cloudHandling: "actor-scoped" },
);

export const POST = withSensitiveRoute(async (security, request) => {
  if (security.mode !== "authenticated") throw new ApiHttpError(403, "FORBIDDEN", "Owner access required.");
  const parsed = calendarPurposeEditSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new ApiHttpError(400, "VALIDATION_ERROR", "Invalid calendar purpose.");
  return success(await saveCalendarPurpose(athleteScopeFor(security.actor), parsed.data));
}, { cloudHandling: "actor-scoped" });
