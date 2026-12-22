import test from "node:test";
import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";
import { athleteScopeFor, buildActorContext } from "../../../packages/core/src/contracts/auth.ts";
import { runDecision } from "../lib/run-check-in.ts";
import { checkInTransaction, runCheckInRequest } from "../lib/server/run-check-in.ts";
import { resolveCoachContext, CoachContextRecordNotFoundError } from "../lib/server/coach-context.ts";
import type { CloudReadComposition } from "../lib/server/cloud-read-handlers.ts";

const actor = buildActorContext({ userId: "owner", activeAthleteId: "athlete",
  permittedAthleteIds: ["athlete"], requestId: "check-in", credentialKind: "session" });
const scope = athleteScopeFor(actor);

test("run feedback accepts RPE or trimmed notes, never a blank review or extra fields", () => {
  const save = { activityId: "run", action: "save" };
  for (const overallRpe of [1, 10]) assert.ok(runDecision.safeParse({ ...save, overallRpe }).success);
  assert.deepEqual(runDecision.parse({ ...save, contextNotes: " good " }), { ...save, contextNotes: "good" });
  for (const value of [{}, { contextNotes: " " }, { contextNotes: "x".repeat(501) }, { overallRpe: 0 },
    { overallRpe: 11 }, { overallRpe: 1.5 }, { overallRpe: 5, userId: "other" }, { action: "dismiss", overallRpe: 2 }]) {
    assert.equal(runDecision.safeParse({ ...save, ...value }).success, false);
  }
});

test("only a current owner session can claim a check-in", async () => {
  const req = new Request("https://example.invalid/api/v1/run-check-ins");
  await assert.rejects(runCheckInRequest({ mode: "local", actor: null }, req), { status: 403 });
  await assert.rejects(runCheckInRequest({ mode: "authenticated", actor }, req), { status: 403 });
  const noAccess = { athleteAccess: { findFirst: async () => null } } as unknown as Prisma.TransactionClient;
  await assert.rejects(checkInTransaction(noAccess, scope), { status: 403 });
});

test("a dismissal targets one owner and one run, with no journal writes or blind retries", async () => {
  let claimed = false;
  const db = {
    athleteAccess: { findFirst: async () => ({ id: "access" }) },
    pendingRunCheckIn: {
      async deleteMany({ where }: { where: Prisma.PendingRunCheckInWhereInput }) {
        assert.equal(where.userId, actor.userId);
        assert.equal(where.athleteId, scope.athleteId);
        assert.equal(where.activityId, "first");
        const count = Number(!claimed);
        claimed = true;
        return { count };
      },
      async findFirst() { return null; },
    },
  } as unknown as Prisma.TransactionClient;
  const input = { activityId: "first", action: "dismiss" } as const;
  assert.deepEqual(await checkInTransaction(db, scope, input), { remaining: 0, run: null });
  await assert.rejects(checkInTransaction(db, scope, input), { status: 409 });
});

test("Coach can reflect on an owner-scoped older run beyond the first page, never a missing record", async () => {
  const selectedRecord = { type: "activity", id: "older" } as const;
  const activity = { title: "Loop", sport: "run", distanceM: 5000, elapsedTimeS: 1600, avgPaceSecPerKm: 320,
    elevationGainM: 20, occurredAt: "2026-12-02T08:00:00.000Z" };
  const composition = {
    coachChat: { getConversationMarker: async () => ({}) },
    coaching: { getActivePlan: async () => null },
    activities: {
      list: async () => ({ items: [{ ...activity, id: "newest" }] }),
      findById: async (input: typeof scope, id: string) => {
        assert.equal(input, scope);
        return id === "older" ? { ...activity, id, occurredAt: "2026-01-01T08:00:00.000Z" } : null;
      },
    },
  } as unknown as CloudReadComposition;
  const input = { topic: "reflect", selectedRecord, now: new Date("2026-12-03T00:00:00Z") } as const;
  const context = await resolveCoachContext(composition, scope, input);
  assert.deepEqual(context.selectedRecord, selectedRecord);
  assert.equal(context.latestActivity?.id, "older");
  assert.equal(context.recentActivities[0].id, "newest");
  await assert.rejects(resolveCoachContext(composition, scope, { ...input, selectedRecord: { ...selectedRecord, id: "foreign" } }), CoachContextRecordNotFoundError);
});
