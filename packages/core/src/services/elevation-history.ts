export const runSports = ["run", "trail_run", "treadmill_run"];
export const periods = [1, 3, 6, 12] as const;

type Run = {
  id: string;
  athleteId: string;
  sport: string;
  occurredAt: Date | string;
  localOccurredAt?: string | null;
  sourceType: string;
  elevationGainM: unknown;
  verifiedZeroGain?: boolean;
  distanceM: unknown;
  minElevationM?: unknown;
  maxElevationM?: unknown;
};

export function hasCompleteGpxElevation(coverage: unknown) {
  if (!coverage || typeof coverage !== "object") return false;
  const { pointCount, elevationPointCount } = coverage as Record<string, unknown>;
  return typeof pointCount === "number" && Number.isSafeInteger(pointCount)
    && pointCount >= 2 && pointCount === elevationPointCount;
}

// Strava validates total_elevation_gain. File imports can use 0 for missing
// ascent, so only accept a file zero with evidence of measured elevations.
export function measuredGain(run: Pick<Run, "sourceType" | "verifiedZeroGain" | "elevationGainM" | "minElevationM" | "maxElevationM">) {
  if (run.elevationGainM == null) return null;
  const gain = Number(run.elevationGainM);
  if (!Number.isFinite(gain) || gain < 0) return null;
  // Activity min/max can come from one or sparse points and cannot prove
  // that a recorded zero represents a fully measured, flat route.
  if (gain === 0 && run.sourceType !== "strava" && !run.verifiedZeroGain) return null;
  return gain;
}

// Match the wall date shown by activity detail, including its UTC fallback.
function day(run: Run) {
  const utc = new Date(run.occurredAt).toISOString().slice(0, 10);
  const local = run.localOccurredAt?.slice(0, 10);
  if (!local || !/^\d{4}-\d\d-\d\d$/.test(local)) return utc;
  const parsed = new Date(local);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(local) ? local : utc;
}

function monthsBefore(date: string, months: number) {
  const [year, month, d] = date.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - months, 0));
  result.setUTCDate(Math.min(d, result.getUTCDate()));
  return result.toISOString().slice(0, 10);
}

export function historyBounds(selected: Run) {
  const date = day(selected);
  // Pad only the index scan for UTC offsets. Apply exact local days below.
  const first = new Date(monthsBefore(date, 12));
  first.setUTCDate(first.getUTCDate() - 1);
  return { gte: first, lt: new Date(selected.occurredAt) };
}

export function elevationHistory(selected: Run, rows: Run[]) {
  const date = day(selected);
  const windows = periods.map(months => ({ months, start: monthsBefore(date, months), count: 0, gain: 0, distance: 0 }));
  for (const row of rows) {
    if (row.athleteId !== selected.athleteId || row.id === selected.id || !runSports.includes(row.sport)) continue;
    const gain = measuredGain(row);
    const distance = Number(row.distanceM);
    if (gain === null || !Number.isFinite(distance) || distance <= 0 || new Date(row.occurredAt) >= new Date(selected.occurredAt)) continue;
    const local = day(row);
    if (local >= date) continue;
    for (const window of windows) {
      if (local < window.start) continue;
      window.gain += gain;
      window.distance += distance;
      window.count++;
    }
  }
  return windows.map(({ months, count, gain, distance }) => ({
    months, count, average: count ? 1000 * gain / distance : null,
  }));
}
