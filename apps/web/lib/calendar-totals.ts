import type { CalendarActivityView, CalendarSessionView } from "./coaching-ui-state";

export type CalendarReadStatus = "available" | "unavailable";
export type CalendarPlanReadStatus = "active" | "none" | "unavailable";
export type CalendarScheduleReadStatus = "effective" | "approved_fallback" | "unavailable";

export type CalendarTotals = {
  recorded: {
    distanceMeters: number;
    durationSeconds: number;
    activityCount: number;
    complete: boolean;
    missingRecordCount: number;
  };
  planned: {
    distanceMeters: number;
    durationSeconds: number;
    sessionCount: number;
    complete: boolean;
    missingRecordCount: number;
  };
};

const eligibleSports = new Set(["run", "trail_run", "treadmill_run"]);

function unique<T extends { id: string }>(items: T[]) {
  const byId = new Map<string, T>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
}

function isWithin(date: string, from: string, to: string) {
  return date >= from && date <= to;
}

/** Pure, source-aware totals for a displayed date range (inclusive). */
export function calculateCalendarTotals(input: {
  from: string;
  to: string;
  sessions: CalendarSessionView[];
  activities: CalendarActivityView[];
  planReadStatus: CalendarPlanReadStatus;
  scheduleReadStatus: CalendarScheduleReadStatus;
  activitiesReadStatus: CalendarReadStatus;
}): CalendarTotals {
  const sessions = unique(input.sessions.filter((session) =>
    isWithin(session.effectiveDate, input.from, input.to)
      && session.kind === "run"
      && session.status !== "skipped",
  ));

  const activities = unique(input.activities.filter(activity =>
    eligibleSports.has(activity.sport) && isWithin(activity.localDate, input.from, input.to),
  ));
  const missingSessionMetrics = sessions.filter((session) => session.distanceMeters === undefined).length;
  const missingActivityMetrics = activities.filter((activity) =>
    !Number.isFinite(activity.distanceMeters) || !Number.isFinite(activity.elapsedTimeSeconds),
  ).length;

  return {
    recorded: {
      distanceMeters: activities.reduce((sum, activity) => sum + (Number.isFinite(activity.distanceMeters) ? activity.distanceMeters : 0), 0),
      durationSeconds: activities.reduce((sum, activity) => sum + (Number.isFinite(activity.elapsedTimeSeconds) ? activity.elapsedTimeSeconds : 0), 0),
      activityCount: activities.length,
      complete: input.activitiesReadStatus === "available" && missingActivityMetrics === 0,
      missingRecordCount: missingActivityMetrics,
    },
    planned: {
      distanceMeters: sessions.reduce((sum, session) => sum + (session.distanceMeters ?? 0), 0),
      durationSeconds: sessions.reduce((sum, session) => sum + session.durationMinutes * 60, 0),
      sessionCount: sessions.length,
      complete: input.planReadStatus === "active"
        && input.scheduleReadStatus === "effective"
        && missingSessionMetrics === 0,
      missingRecordCount: missingSessionMetrics,
    },
  };
}

export function weeklyProgress(from: string, to: string, today: string, sessions: CalendarSessionView[], activities: CalendarActivityView[]) {
  const planned = unique(sessions.filter(s => s.kind === "run" && s.status !== "skipped" && isWithin(s.effectiveDate, from, to)));
  const due = planned.filter(s => s.effectiveDate <= today);
  const linked = new Set(due.map(s => s.completion?.activityId).filter(Boolean));
  const recorded = unique(activities.filter(a => eligibleSports.has(a.sport) && isWithin(a.localDate, from, to) && a.localDate <= today));
  const matched = recorded.filter(a => linked.has(a.id));
  const extra = recorded.filter(a => !linked.has(a.id));

  function target(rows: CalendarSessionView[]) {
    return {
      count: rows.length,
      minutes: rows.reduce((sum, s) => sum + s.durationMinutes, 0),
      meters: rows.every(s => s.distanceMeters !== undefined) ? rows.reduce((sum, s) => sum + (s.distanceMeters ?? 0), 0) : null,
    };
  }
  function actual(rows: CalendarActivityView[]) {
    // Cloud imports have historically defaulted absent elevation to zero.
    const known = rows.filter(a => a.elevationGainMeters > 0);
    return {
      count: rows.length,
      minutes: rows.reduce((sum, a) => sum + a.elapsedTimeSeconds, 0) / 60,
      meters: rows.reduce((sum, a) => sum + a.distanceMeters, 0),
      ascent: known.reduce((sum, a) => sum + a.elevationGainMeters, 0),
      coverage: known.length,
    };
  }
  return { planned: target(planned), due: target(due), matched: actual(matched), extra: actual(extra), recorded: actual(recorded) };
}
