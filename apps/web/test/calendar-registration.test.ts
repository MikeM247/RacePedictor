import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { athleteScopeFor, buildActorContext } from "../../../packages/core/src/contracts/auth.ts";
import { trainingPlanSchema } from "../../../packages/core/src/contracts/coaching.ts";
import { emptyRegistration, parseRaces, raceWorkouts, registrationInput, reminderDue, validRaceUrl } from "../lib/race-registration.ts";
import { registrationRequest, registrationTransaction } from "../lib/server/race-registration.ts";

const actor = buildActorContext({
  userId: "owner-a", permittedAthleteIds: ["athlete-a"], activeAthleteId: "athlete-a",
  requestId: "fixture", credentialKind: "session",
});
const scope = athleteScopeFor(actor);
const input = { ...emptyRegistration, planId: "plan-a", sessionId: "run-a" };
const due = { ...input, title: "Harbour Race", prescribedDate: "2026-08-10", date: "2026-08-10", opensOn: "2026-08-05", remind: true };

test("race registration accepts plain web addresses and a consistent opt-in only", () => {
  for (const url of ["https://example.org/a?b=c#d", "http://example.org"]) assert.ok(validRaceUrl(url));
  for (const url of ["javascript:alert(1)", "data:,test", "//example.org", "http:///host", "https://user:pw@host", "https://a b", "https://a\nb", "https://a/" + "x".repeat(2048)])
    assert.equal(registrationInput({ ...input, url }), null);
  for (const extra of [{ athleteId: "other" }, { revision: -1 }, { remind: true }, { opensOn: "2026-02-29" }, { remind: true, registered: true, opensOn: due.opensOn }])
    assert.equal(registrationInput({ ...input, ...extra }), null);
  assert.deepEqual(registrationInput(input), input);
  assert.throws(() => parseRaces([{ ...due, url: "javascript:alert(1)" }]));
  assert.equal(reminderDue(due, "2026-08-04"), false);
  assert.equal(reminderDue(due, due.opensOn), true);
  assert.equal(reminderDue(due, due.date), true);
  assert.equal(reminderDue({ ...due, registered: true }, due.date), false);
  assert.equal(reminderDue(due, "2026-08-11"), false);
});

test("only uniquely matched race runs qualify, excluding drills and ambiguous distance matches", () => {
  const target = { targetDate: due.date, distanceMeters: 10000, eventName: "Harbour 10K" };
  const run = { kind: "run", scheduledDate: due.date, id: "run", title: target.eventName, distanceMeters: 10000 };
  const easy = { ...run, id: "easy", title: "Easy" };
  assert.deepEqual(raceWorkouts([run, easy, { ...run, title: "Race pace" }, { ...run, kind: "rest" }], [target]), [run]);
  assert.deepEqual(raceWorkouts([easy, { ...easy, id: "other" }], [target]), []);
  assert.deepEqual(raceWorkouts([{ ...run, title: "Pre-race shakeout" }], []), []);
});

const parsedPlan = trainingPlanSchema.parse({
  id: "plan-a", athleteId: "athlete-a", goalId: "goal-a", goalRevision: 1, routineRevision: 1,
  version: 1, revision: 2, startsOn: "2026-08-10", endsOn: "2026-08-16", timezone: "Africa/Johannesburg",
  weeklyStructure: [{ weekStartsOn: "2026-08-10", focus: "Synthetic week", sessionIds: ["run-a"] }],
  workouts: [{ id: "run-a", kind: "run", scheduledDate: "2026-08-10", title: "Harbour Race", purpose: "Aerobic base", prescription: "Run easily for 30 minutes.", cautions: [], durationMinutes: 30 }],
  contextArtifactId: "context-a", createdAt: "2026-08-09T08:00:00.000Z",
  approval: { goalRationale: "Synthetic rationale", rationale: "Synthetic rationale", summary: "Synthetic plan", assumptions: [], cautions: [], sourceHistoryFingerprint: "a".repeat(64), contentHash: "b".repeat(64) },
  status: "active", activatedAt: "2026-08-09T09:00:00.000Z", activatedBy: "user",
});
if (parsedPlan.status !== "active") throw new Error("Expected an active plan fixture");
const plan = parsedPlan;

test("registration read and update use the verified owner and prescribed plan session", async () => {
  let rows: object[] = [];
  const owner = { userId: actor.userId, athleteId: plan.athleteId };
  const key = { ...owner, planId: plan.id, sessionId: input.sessionId };
  const db = {
    athleteAccess: { findFirst: async ({where}: {where: typeof owner & {role:string}}) =>
      where.userId === actor.userId && where.athleteId === plan.athleteId && where.role === "owner" ? {id: "access"} : null },
    trainingPlanProjection: { findMany: async () => [{ athleteId: plan.athleteId, planId: plan.id, planVersion: 1,
      planStatus: "active", active: true, contentHash: plan.approval.contentHash, plan }] },
    trainingPlanGoalContextProjection: { findUnique: async () => null },
    calendarSessionProjection: { findMany: async () => [] },
    raceRegistration: {
      findMany: async ({where}: {where: object}) => {
        assert.deepEqual(where, { ...owner, planId: plan.id });
        return rows;
      },
      create: async ({data}: {data: typeof key & typeof emptyRegistration}) => {
        assert.deepEqual(data, { ...key, ...emptyRegistration, registered: true, revision: 1 });
        rows = [{ ...emptyRegistration, sessionId: data.sessionId, registered: true, revision: 1 }];
      },
      updateMany: async ({where, data}: {where: typeof key & {revision:number}, data: typeof emptyRegistration}) => {
        assert.deepEqual(where, { ...key, revision: where.revision });
        if (where.revision !== 1) return { count: 0 };
        rows = [{ ...data, sessionId: where.sessionId }];
        return { count: 1 };
      },
    },
  } as unknown as Prisma.TransactionClient;
  for (const change of [undefined, input])
    await assert.rejects(registrationTransaction(db, { ...scope, actor: { ...actor, userId: "other" } }, change), { status: 403 });
  assert.equal((await registrationTransaction(db, scope))[0].registered, false);
  for (const bad of [{ planId: "other-plan" }, { sessionId: "other-session" }])
    await assert.rejects(registrationTransaction(db, scope, { ...input, ...bad }), { status: 409 });
  await assert.rejects(registrationTransaction(db, scope, { ...input, opensOn: "2026-08-11" }), { status: 400 });
  assert.equal((await registrationTransaction(db, scope, { ...input, registered: true }))[0].registered, true);
  assert.equal((await registrationTransaction(db, scope, { ...input, revision: 1 }))[0].registered, false);
  await assert.rejects(registrationTransaction(db, scope, { ...input, revision: 3 }), { status: 409 });
});

test("the registration handler rejects cross-origin writes before connecting", async () => {
  const req = new Request("https://fixture.invalid/api/v1/coaching/calendar/registrations", {
    method: "PUT", headers: { origin: "https://other.invalid", "content-type": "application/json" }, body: JSON.stringify(input),
  });
  await assert.rejects(registrationRequest({ mode: "authenticated", actor }, req), { status: 403 });
});

test("a training run can host one reversible organised race without rewriting the plan", async () => {
  const workout = { ...plan.workouts[0], title: "Steady run" };
  const training = { ...plan, workouts: [workout] };
  const original = JSON.stringify(training);
  type Row = typeof emptyRegistration & { sessionId: string };
  let row: Row | undefined;
  let skipped = false;
  const db = {
    athleteAccess: { findFirst: async () => ({ id: "owner" }) },
    trainingPlanProjection: { findMany: async () => [{ athleteId: plan.athleteId, planId: plan.id,
      planVersion: 1, planStatus: "active", active: true, contentHash: plan.approval.contentHash, plan: training }] },
    trainingPlanGoalContextProjection: { findUnique: async () => null },
    calendarSessionProjection: { findMany: async () => [{ sessionId: workout.id, effectiveSession: workout,
      status: skipped ? "skipped" : "upcoming" }] },
    raceRegistration: {
      findMany: async () => row ? [row] : [],
      create: async ({data}: {data: Row & { userId: string; athleteId: string; planId: string }}) => {
        assert.equal(row, undefined);
        const { userId, athleteId, planId, ...fields } = data;
        assert.deepEqual([userId, athleteId, planId], [actor.userId, plan.athleteId, plan.id]);
        row = fields;
      },
      updateMany: async ({where, data}: {where: Row; data: Row}) => {
        if (where.revision !== row?.revision) return { count: 0 };
        row = { ...data, sessionId: where.sessionId };
        return { count: 1 };
      },
    },
  } as unknown as Prisma.TransactionClient;
  const details = { ...input, raceName: "Riverside 7K", url: "https://example.org/7k", paid: true,
    opensOn: "2026-08-09", remind: true };
  for (const extra of [{ raceName: " " }, { raceName: "a".repeat(121) }, { paid: "yes" }, { organised: 0 }])
    assert.equal(registrationInput({ ...details, ...extra }), null);
  assert.deepEqual(await registrationTransaction(db, scope), []);
  await assert.rejects(registrationTransaction(db, scope, input), { status: 400 });
  const [created] = await registrationTransaction(db, scope, details);
  assert.equal(created.title, "Steady run");
  assert.equal(created.paid, true);
  assert.equal(created.registered, false);
  assert.equal(reminderDue(created, created.date), true);
  const [hidden] = await registrationTransaction(db, scope, { ...details, revision: 1, organised: false, url: null, paid: false });
  assert.equal(hidden.url, details.url);
  assert.equal(hidden.paid, true);
  assert.equal(reminderDue(hidden, hidden.date), false);
  assert.deepEqual((await registrationTransaction(db, scope)), [hidden]);
  const [restored] = await registrationTransaction(db, scope, { ...details, revision: 2, registered: true, paid: false, remind: false });
  assert.equal(restored.registered, true);
  assert.equal(restored.paid, false);
  assert.equal(restored.revision, 3);
  assert.equal(JSON.stringify(training), original);
  skipped = true;
  assert.deepEqual(await registrationTransaction(db, scope), []);
  await assert.rejects(registrationTransaction(db, scope, { ...details, revision: 3 }), { status: 409 });
});
