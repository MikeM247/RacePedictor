import assert from "node:assert/strict";
import test from "node:test";
import { elevationHistory, measuredGain, historyBounds } from "../src/services/elevation-history.ts";

const run = { id: "selected", athleteId: "owner", sourceType: "strava", sport: "run",
  occurredAt: "2024-03-30T23:00:00Z", localOccurredAt: "2024-03-31T01:00:00", distanceM: 8000, elevationGainM: 84 };
const prior = { ...run, id: "earlier", occurredAt: "2024-02-28T23:00:00Z", localOccurredAt: "2024-02-29T01:00:00", distanceM: 1000, elevationGainM: 40 };

test("clamps to leap day, weights by distance and excludes selected date and later instants", () => {
  assert.equal(historyBounds(run).gte.toISOString(), "2023-03-30T00:00:00.000Z");
  const rows = [prior, { ...prior, id: "flat", sport: "trail_run", distanceM: 9000, elevationGainM: 0 },
    { ...prior, id: "older", localOccurredAt: "2024-02-28", sport: "treadmill_run" },
    { ...prior, id: run.id }, { ...prior, athleteId: "other" }, { ...prior, sport: "other" },
    { ...prior, localOccurredAt: run.localOccurredAt }, { ...prior, occurredAt: "2024-04-01T00:00:00Z" },
    { ...prior, distanceM: 0 }, { ...prior, distanceM: NaN }, { ...prior, elevationGainM: null },
    { ...prior, sourceType: "csv", elevationGainM: 0 }, { ...prior, elevationGainM: -1 }];
  const result = elevationHistory(run, rows);
  assert.deepEqual(result[0], { months: 1, count: 2, average: 4 });
  assert.deepEqual(result.map(x => x.count), [2,3,3,3]);
  assert.equal(result[1].average, 80/11);
});

test("uses exact inclusive local starts across year boundaries and no fabricated averages", () => {
  const rows = ["2023-12-31","2023-09-30","2023-03-31","2023-03-30"].map(date => ({
    ...prior, id: date, occurredAt: date+"T00:00:00Z", localOccurredAt: null,
  }));
  assert.deepEqual(elevationHistory(run, rows).map(x => x.count), [0,1,2,3]);
  assert.equal(elevationHistory(run, rows)[0].average, null);
  assert.equal(measuredGain({ ...prior, elevationGainM: 0 }), 0);
  for (const sparse of [
    { sourceType: "gpx", elevationGainM: 0, minElevationM: 10, maxElevationM: 30 },
    { sourceType: "gpx", elevationGainM: 0, minElevationM: 10, maxElevationM: 10 },
  ]) assert.equal(measuredGain(sparse), null);
  assert.equal(measuredGain({ ...prior, sourceType: "strava", elevationGainM: 0 }), 0);
  assert.equal(measuredGain({ ...prior, sourceType: "strava", elevationGainM: 12 }), 12);
  assert.equal(measuredGain({ ...prior, sourceType: "gpx", elevationGainM: 12 }), 12);
  assert.equal(measuredGain({ ...prior, sourceType: "csv", elevationGainM: undefined }), null);
  assert.equal(measuredGain({ ...prior, sourceType: "csv", verifiedZeroGain: true, elevationGainM: 0 }), 0);
  assert.equal(measuredGain({ ...prior, elevationGainM: undefined }), null);
});
