import assert from "node:assert/strict";
import test from "node:test";
import { athleteScopeFor, buildActorContext } from "../../core/src/contracts/auth.ts";
import { measuredGain } from "../../core/src/services/elevation-history.ts";
import { parseGpxActivity } from "../src/local-activity-file-importer.js";
import { activityDetailResponseSchema } from "../../core/src/contracts/activity.ts";
import { PrismaCloudActivityRepository } from "../src/cloud/prisma-cloud-activity-repository.js";

const scope = athleteScopeFor(buildActorContext({ userId: "owner", permittedAthleteIds: ["runner"], activeAthleteId: "runner", requestId: "detail", credentialKind: "session" }));
const run = { id: "selected", athleteId: "runner", sport: "run", sourceType: "strava", occurredAt: new Date("2026-03-01T09:00:00Z"),
  endedAt: new Date("2026-03-01T09:30:00Z"), createdAt: new Date(), elapsedTimeS: 1800, distanceM: 5000, elevationGainM: 50,
  elevationLossM: 10, avgPaceSecPerKm: 360, dedupeHash: "test" };

test("one bounded scoped history read only on requested detail, with no foreign records or raw history in response", async () => {
  const queries = [];
  const repo = new PrismaCloudActivityRepository({ prisma: { activity: {
    findFirst: async ({ where }) => where.athleteId === run.athleteId && where.id === run.id && where.deletedAt === null ? run : null,
    findMany: async query => {
      queries.push(query);
      return ["runner","foreign"].map(athleteId => ({ ...run, id: "prior", athleteId, occurredAt: new Date("2026-02-10T07:00:00Z") }));
    },
  } } });
  await assert.rejects(repo.findById({ ...scope, athleteId: "foreign" }, run.id, { includeElevation: true }));
  assert.equal(await repo.findById(scope, "absent", { includeElevation: true }), null);
  assert.equal((await repo.findById(scope, run.id)).elevationHistory, undefined);
  assert.equal(queries.length, 0);
  const activity = await repo.findById(scope, run.id, { includeElevation: true });
  assert.equal(queries.length, 1);
  const { where, select } = queries[0];
  assert.equal(where.athleteId, "runner");
  assert.equal(where.deletedAt, null);
  assert.equal(where.id.not, run.id);
  assert.deepEqual(where.occurredAt.lt, run.occurredAt);
  assert.ok(where.occurredAt.gte instanceof Date);
  assert.equal(select.splits, undefined);
  const payload = activityDetailResponseSchema.parse({ activity });
  assert.deepEqual(payload.activity.elevationHistory[0], { months: 1, count: 1, average: 10 });
});

test("failed benchmark read preserves detail and reports unavailable", async () => {
  const repo = new PrismaCloudActivityRepository({ prisma: { activity: {
    findFirst: async () => run, findMany: async () => { throw new Error("offline"); },
  } } });
  assert.equal((await repo.findById(scope, run.id, { includeElevation: true })).elevationHistory, null);
});

test("cloud detail and history use only GPX coverage belonging to the original normalized upload", async () => {
  const stages = [];
  const activities = [[10, null, 30], [10, null, null], [10, 10, 10], [10, 20, 30], [10, 10, 10]]
    .map((readings, index) => {
      const points = readings.map((value, point) => `<trkpt lat="${-29 + point / 100}" lon="31">
        ${value === null ? "" : `<ele>${value}</ele>`}<time>2026-02-0${index + 1}T05:0${point}:00Z</time>
      </trkpt>`).join("");
      const { activity, coverage } = parseGpxActivity(Buffer.from(
        `<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`,
      ), { athleteId: run.athleteId });
      const rawFileId = `raw-${index}`;
      const importId = `import-${index}`;
      stages.push({
        importId, rawFileId, dedupeHash: activity.dedupeHash,
        payloadJson: { normalized: activity, coverage },
        athleteId: activity.athleteId, status: index === 4 ? "duplicate" : "normalized", sourceType: "gpx",
      });
      return {
        ...run, ...activity, id: rawFileId, sourceFileId: rawFileId, sourceFile: { importId },
        occurredAt: new Date(activity.occurredAt), endedAt: new Date(activity.endedAt),
      };
    });

  activities.push({ ...run, id: "provider-flat", elevationGainM: 0, occurredAt: new Date("2026-02-06T09:00:00Z") });
  activities.push(run);
  const repo = new PrismaCloudActivityRepository({ prisma: {
    activity: {
      findFirst: async ({ where }) => activities.find(row => row.id === where.id && row.athleteId === where.athleteId),
      findMany: async ({ where }) => activities.filter(row => row.occurredAt < where.occurredAt.lt),
    },
    stagingActivity: {
      findMany: async ({ where }) => stages.filter(stage => stage.athleteId === where.athleteId
        && stage.status === where.status && stage.sourceType === where.sourceType
        && where.importId.in.includes(stage.importId) && where.rawFileId.in.includes(stage.rawFileId)),
    },
  } });
  const details = [];
  for (const { id } of activities) {
    const activity = await repo.findById(scope, id, { includeElevation: true });
    details.push(activityDetailResponseSchema.parse({ activity }).activity);
  }
  assert.deepEqual(details.map(measuredGain), [null, null, 0, 20, null, 0, 50]);
  assert.deepEqual(details[3].elevationHistory[0], { months: 1, count: 1, average: 0 });
  const expected = 20000 / (details[2].distanceM + details[3].distanceM + details[5].distanceM);
  assert.ok(details.at(-1).elevationHistory.every(({ count, average }) => count === 3 && average === expected));
});
