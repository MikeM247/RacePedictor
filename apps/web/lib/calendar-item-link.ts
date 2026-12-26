export const calendarRecordId = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/u;
export const calendarDate = /^\d{4}-\d{2}-\d{2}$/u;
export function validCalendarDate(value: string) {
  if (!calendarDate.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
export type CalendarItemReference = { type: "activity" | "session"; id: string; planId?: string };

export function calendarItemHref(reference: CalendarItemReference, options: { date?: string; returnTo?: string; view?: "history"; recovery?: string } = {}) {
  const params = new URLSearchParams();
  params.set(reference.type === "activity" ? "activityId" : "plannedSessionId", reference.id);
  if (reference.type === "session" && reference.planId && calendarRecordId.test(reference.planId)) params.set("planId", reference.planId);
  if (options.date && validCalendarDate(options.date)) params.set("date", options.date);
  if (options.returnTo) params.set("returnTo", options.returnTo);
  if (options.view) params.set("view", options.view);
  if (options.recovery) params.set("recovery", options.recovery);
  return "/dashboard/calendar?" + params;
}

export function coachItemHref(reference: CalendarItemReference, returnTo?: string) {
  const params = new URLSearchParams({ recordType: reference.type, recordId: reference.id });
  if (reference.type === "session" && reference.planId && calendarRecordId.test(reference.planId)) params.set("planId", reference.planId);
  if (returnTo) params.set("returnTo", returnTo);
  return "/dashboard/coach?" + params;
}
