import { CalendarPage } from "../../../components/coaching/coaching-pages";
import { shouldRenderOnlineUi } from "../../../lib/server/online-ui-mode";
import { readCloudEnvironment } from "../../../lib/server/cloud-environment";
import { calendarRecordId, validCalendarDate } from "../../../lib/calendar-item-link";

type CalendarSearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function CalendarRoute({ searchParams }: { searchParams: CalendarSearchParams }) {
  const params = await searchParams;
  const initialDate = typeof params.date === "string" && validCalendarDate(params.date) ? params.date : undefined;
  const rawSession = params.plannedSessionId ?? params.session;
  const rawActivity = params.activityId;
  const focusSessionId = typeof rawSession === "string" && calendarRecordId.test(rawSession) ? rawSession : undefined;
  const focusActivityId = typeof rawActivity === "string" && calendarRecordId.test(rawActivity) ? rawActivity : undefined;
  const invalidReference = (rawSession !== undefined && !focusSessionId) || (rawActivity !== undefined && !focusActivityId) || Boolean(focusSessionId && focusActivityId);
  return <CalendarPage key={JSON.stringify([focusSessionId, focusActivityId, initialDate, params.view])}
    initialDate={initialDate}
    focusSessionId={invalidReference ? undefined : focusSessionId}
    focusActivityId={invalidReference ? undefined : focusActivityId}
    invalidReference={invalidReference}
    initialHistory={params.view === "history"}
    onlineMode={shouldRenderOnlineUi(readCloudEnvironment())}
  />;
}
