import assert from "node:assert/strict";
import test from "node:test";
import { athleteScopeFor, buildActorContext } from "../../core/src/contracts/auth.ts";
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
