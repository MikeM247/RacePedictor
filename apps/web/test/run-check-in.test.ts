import test from "node:test";
import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";
import { trainingPlanSchema } from "../../../packages/core/src/contracts/coaching.ts";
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

test("confirming the effective workout needs no RPE or notes and cannot be smuggled into dismissal", () => {
  const match = { planId: "plan", sessionId: "easy", date: "2026-12-22", revision: 3 };
  const input = { action: "save", activityId: "run", match };
  assert.deepEqual(runDecision.parse(input), input);
  assert.equal(runDecision.safeParse({ ...input, action: "dismiss" }).success, false);
  assert.equal(runDecision.safeParse({ ...input, match: { ...match, revision: 0 } }).success, false);
  assert.equal(runDecision.safeParse({ ...input, match: { ...match, userId: "other" } }).success, false);
  assert.equal(runDecision.safeParse({ action: "unlink", activityId: "run" }).success, false);
});

test("check-ins use the effective local day and recheck changes before accepting a match", async () => {
  const plan = trainingPlanSchema.parse({
    id: "plan", athleteId: scope.athleteId, goalId: "goal", goalRevision: 1, routineRevision: 1,
    version: 1, revision: 1, startsOn: "2026-12-21", endsOn: "2026-12-27", timezone: "Africa/Johannesburg",
    weeklyStructure: [{ weekStartsOn: "2026-12-21", focus: "Base", sessionIds: ["easy"] }],
    workouts: [{ id: "easy", kind: "run", scheduledDate: "2026-12-23", title: "Supporting run",
      purpose: "Aerobic base", prescription: "Run easily.", cautions: [], durationMinutes: 64, distanceMeters: 8000 }],
    contextArtifactId: "context", createdAt: "2026-12-19T08:00:00.000Z",
    approval: { goalRationale: "Base", rationale: "Base", summary: "Base", assumptions: [], cautions: [],
      sourceHistoryFingerprint: "a".repeat(64), contentHash: "b".repeat(64) },
    status: "active", activatedAt: "2026-12-20T09:00:00.000Z", activatedBy: "user",
  });
  if (plan.status !== "active") throw new Error("Expected active plan");
  const date = "2026-12-22";
  const activity = { id: "actual", occurredAt: new Date("2026-12-21T22:15:00Z"), title: "Morning Run",
    localOccurredAt: null, distanceM: 8100, elapsedTimeS: 3826, avgPaceSecPerKm: 472 };
  const row = { planId: plan.id, sessionId: "easy", prescribedSession: plan.workouts[0],
    effectiveSession: { ...plan.workouts[0], scheduledDate: date }, status: "upcoming", revision: 2 };
  const links: object[] = [];
  const db = {
    athleteAccess: { findFirst: async () => ({ id: "access" }) },
    activity: { findFirst: async () => activity },
    pendingRunCheckIn: { findFirst: async () => ({ activity }), count: async () => 1 },
    trainingPlanProjection: { findMany: async () => [{ athleteId: plan.athleteId, planId: plan.id,
      planVersion: 1, planStatus: "active", active: true, contentHash: plan.approval.contentHash, plan }] },
    calendarSessionProjection: { findMany: async () => [row] },
    runSessionMatch: { findFirst: async () => null, findMany: async () => links, deleteMany: async () => ({}),
      create: async ({ data }: { data: object }) => links.push(data) },
  } as unknown as Prisma.TransactionClient;
  const pending = await checkInTransaction(db, scope);
  assert.ok("run" in pending);
  assert.deepEqual(pending.run?.candidates.map(s => [s.date, s.distanceMeters]), [[date, 8000]]);
  assert.equal(links.length, 0);
  const match = { planId: plan.id, sessionId: "easy", date, revision: 2 };
  const decision = { action: "link", activityId: activity.id, match } as const;
  row.revision++;
  await assert.rejects(checkInTransaction(db, scope, decision), { status: 409 });
  match.revision++;
  row.status = "skipped";
  await assert.rejects(checkInTransaction(db, scope, decision), { status: 409 });
  row.status = "upcoming";
  await checkInTransaction(db, scope, decision);
  assert.deepEqual(links, [{ userId: actor.userId, athleteId: scope.athleteId, activityId: activity.id, planId: plan.id, sessionId: "easy" }]);
});


test("Calendar-selected older or skipped session remains distinct from the true up-next session", async () => {
  const planned = (id: string, date: string, status: string, completion?: { id: string; activityId: string }) => ({
    id, effectiveDate: date, prescribedDate: "2026-12-21", title: id, kind: "run", status,
    revision: 3, purpose: "Base", prescription: "Easy pace", durationMinutes: 40, distanceMeters: 6000,
    cautions: [], warnings: [], completion,
  });
  const selected = planned("past", "2026-12-22", "skipped");
  const matched = planned("matched", "2026-12-23", "upcoming", { id: "match", activityId: "actual" });
  const next = planned("next", "2026-12-27", "upcoming");
  const activity = { id: "actual", title: "Actual", sport: "run", distanceM: 5100, elapsedTimeS: 1800, avgPaceSecPerKm: 353, occurredAt: "2026-12-23T08:00:00Z" };
  const composition = {
    coachChat: { getConversationMarker: async () => ({}) },
    coaching: { getActivePlan: async (s: typeof scope) => { assert.equal(s, scope); return { id: "plan", startsOn: "2026-12-20", endsOn: "2026-12-30", timezone: "Africa/Johannesburg", version: 2, approval: { contentHash: "a".repeat(64) }, workouts: [] }; } },
    calendarSessions: { listActiveCalendar: async (s: typeof scope) => { assert.equal(s, scope); return [selected, matched, next]; } },
    activities: { list: async () => ({ items: [activity] }), findById: async () => null, currentRevision: async () => 1 },
    activityReviews: { get: async () => ({ status: "unavailable" }) },
    journal: { listWellbeing: async () => [] },
  } as unknown as CloudReadComposition;
  const now = new Date("2026-12-26T08:00:00Z");
  const context = await resolveCoachContext(composition, scope, { topic: "prepare", selectedRecord: { type: "session", id: "past" }, now });
  assert.equal(context.selectedRecord?.id, "past");
  assert.equal(context.selectedSession?.id, "past");
  assert.equal(context.selectedSession?.planId, "plan");
  assert.equal(context.selectedSession?.revision, 3);
  assert.equal(context.selectedSession?.status, "skipped");
  assert.equal(context.nextSession?.id, "next");
  assert.match(context.opening.text, /past.*2026-12-22.*skipped/);
  const reflection = await resolveCoachContext(composition, scope, { topic: "reflect", selectedRecord: { type: "activity", id: "actual" }, now });
  assert.equal(reflection.matchedSession?.id, "matched");
  assert.equal(reflection.matchedSession?.completionActivityId, "actual");
  await assert.rejects(resolveCoachContext(composition, scope, { topic: "prepare", selectedRecord: { type: "session", id: "foreign" }, now }), CoachContextRecordNotFoundError);
});
