import { redirect } from "next/navigation";
import { calendarRecordId, validCalendarDate } from "../../../lib/calendar-item-link";
import { safeRecoveryPath } from "../../../lib/recovery-context";

export const dynamic = "force-dynamic";

// Preserve bookmarks and recoverable context; there is no separate Training destination.
export default async function ActivitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const source = await searchParams;
  const params = new URLSearchParams({ view: "history" });
  if (typeof source.activityId === "string") {
    params.set("activityId", calendarRecordId.test(source.activityId) ? source.activityId : "!");
    if (source.returnTo || source.recovery) params.delete("view");
  }
  if (typeof source.date === "string" && validCalendarDate(source.date)) params.set("date", source.date);
  if (typeof source.recovery === "string" && calendarRecordId.test(source.recovery)) params.set("recovery", source.recovery);
  if (typeof source.returnTo === "string") {
    const target = safeRecoveryPath(source.returnTo, "/dashboard/calendar?view=history");
    params.set("returnTo", target);
  }
  redirect("/dashboard/calendar?" + params);
}
