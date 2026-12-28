import type { CalendarActivityView, CalendarMonthRange, CalendarSessionView } from "./coaching-ui-state.ts";
import { HomeResource } from "./home-cache.ts";

export type CalendarSnapshot = {
  planVersion?: number;
  monthContext?: {
    startsOn: string; endsOn: string; editable: boolean;
    purposes: { month: string; purpose: string | null; revision: number }[];
  };
  weekPurposes?: { monday: string; focus: string; purpose: string | null; revision: number; editable: boolean }[];
  planId?: string;
  timezone: string;
  sessions: CalendarSessionView[];
  activities: CalendarActivityView[];
  activitiesReadStatus: "available" | "unavailable";
  planReadStatus: "active" | "none" | "unavailable";
  scheduleReadStatus: "effective" | "approved_fallback" | "unavailable";
};

type CalendarRead = (path: string, signal: AbortSignal) => Promise<unknown>;
type MonthRange = Pick<CalendarMonthRange, "month" | "from" | "to">;

// The caller provides normalization so the dashboard layout doesn't load Calendar UI code.
export class CalendarCache {
  private readonly months = new Map<string, HomeResource<CalendarSnapshot>>();
  private readonly read: CalendarRead;
  readonly plan: HomeResource<{ startsOn: string; endsOn: string } | null>;
  readonly context: HomeResource<string>;
  view?: { anchor: string; selected: string; timezone: string };

  constructor(read: CalendarRead) {
    this.read = read;
    // Neither supplemental endpoint can hold up the calendar grid.
    this.plan = new HomeResource(async (signal) => {
      const active = await read("coaching/plans/active", signal) as { startsOn?: string; endsOn?: string } | null;
      const { startsOn = "", endsOn = "" } = active ?? {};
      return /^\d{4}-\d{2}-\d{2}$/.test(startsOn) && /^\d{4}-\d{2}-\d{2}$/.test(endsOn) ? { startsOn, endsOn } : null;
    });
    this.context = new HomeResource(async (signal) => {
      const today = await read("coaching/today", signal) as { stale?: { isStale?: boolean; reason?: string } } | null;
      return today?.stale?.isStale ? String(today.stale.reason ?? "The approved schedule was built from older activity history.") : "";
    });
  }

  month(range: MonthRange, parse: (value: unknown, range: MonthRange) => CalendarSnapshot) {
    const { month, from, to } = range;
    const key = [month, from, to].join("/");
    let resource = this.months.get(key);
    if (!resource) {
      resource = new HomeResource(async (signal, previous) => {
        const value = await this.read(`coaching/calendar?from=${from}&to=${to}`, signal);
        const next = parse(value, { month, from, to });
        if (previous && (
          (next.activitiesReadStatus === "unavailable" && previous.activitiesReadStatus === "available") ||
          (next.planReadStatus === "unavailable" && previous.planReadStatus !== "unavailable") ||
          (next.scheduleReadStatus === "unavailable" && previous.scheduleReadStatus !== "unavailable")
        )) throw new Error("Incomplete calendar refresh");
        return next;
      });
      this.months.set(key, resource);
    }
    return resource;
  }

  // Touch only committed visits. Adjacent months can include the same boundary weeks.
  remember(view: NonNullable<CalendarCache["view"]>, current: HomeResource<CalendarSnapshot>) {
    this.view = view;
    for (const [key, resource] of this.months) {
      if (resource !== current) continue;
      this.months.delete(key);
      this.months.set(key, current);
      break;
    }
    while (this.months.size > 12) {
      const oldest = this.months.entries().next().value!;
      this.months.delete(oldest[0]);
      oldest[1].clear();
    }
  }

  private resources() { return [this.plan, this.context, ...this.months.values()]; }
  ensure() { this.resources().forEach((resource) => resource.ensure()); }
  invalidate() { this.resources().forEach((resource) => resource.invalidate()); }
  refreshMatches() {
    // Refresh the most recently viewed month, mark other visits stale.
    const last = Array.from(this.months.values()).at(-1);
    this.months.forEach(resource => resource === last ? resource.refreshCached() : resource.invalidate());
  }
  clear() {
    this.view = undefined;
    this.resources().forEach((resource) => resource.clear());
    // Keep empty resource handles valid for effect remounts. A new scope owns a new map.
  }
}
