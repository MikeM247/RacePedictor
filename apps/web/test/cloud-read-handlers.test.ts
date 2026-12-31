import { readMonthContext, readWeekPurposes, saveCalendarPurpose } from "../lib/server/week-purposes.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { calendarPurposeEditSchema, weekEditSchema, trainingPlanSchema } from "../../../packages/core/src/contracts/coaching.ts";
import { buildCoachingReviewContext } from "../../../packages/core/src/services/coaching-review-context.ts";
import { athleteScopeFor, buildActorContext } from "../../../packages/core/src/contracts/auth.ts";
import { ApiHttpError } from "../lib/server/api-response.ts";
import { activityFeedbackResponseSchema } from "../../../packages/core/src/contracts/activity-review.ts";
import { readActivityDetailResponse, readActivityFeedbackResponse } from "../lib/activities-api-client.ts";
import {
  CalendarSessionAmendmentError,
  PrismaCloudActivityRepository,
  TrainingPlanActivationError,
} from "../../../packages/db/src/cloud/index.js";
import type { CloudCalendarSession } from "../../../packages/db/src/cloud/index.js";
import { createSyntheticTestActor } from "../lib/server/auth.ts";
import {
  handleCloudActivities,
  handleCloudActivity,
  handleCloudActivityFeedback,
  handleCloudActivePlan,
  handleCloudActiveGoalContext,
  handleCloudCalendar,
  handleCloudCoachingReviewContext,
  handleCloudOnlineStatus,
  handleCloudPlan,
  handleCloudPlanActivation,
  handleCloudPlanHistory,
  handleCloudSessionAmendment,
  handleCloudSessionAmendmentHistory,
  handleCloudSyncChanges,
  handleCloudToday,
  type CloudReadComposition,
} from "../lib/server/cloud-read-handlers.ts";
import type { SensitiveRouteContext } from "../lib/server/route-security.ts";

const security: SensitiveRouteContext = {
  mode: "authenticated",
  actor: createSyntheticTestActor("owner-a", ["athlete-a"]),
};
const ownerSecurity: SensitiveRouteContext = {
  mode: "authenticated",
  actor: buildActorContext({
    userId: "owner-a",
    permittedAthleteIds: ["athlete-a"],
    activeAthleteId: "athlete-a",
    requestId: "request-plan-activation",
    credentialKind: "session",
  }),
};
const now = new Date("2026-08-10T06:00:00.000Z");

test("cloud activity feedback uses one contract envelope accepted by the client", async () => {
  const activityId = "activity-a";
  const athleteFeedback = {
    id: "feedback-a", athleteId: "athlete-a", activityId, revision: 1, activityRevision: 1,
    headline: "Approved athlete reflection", summary: "The effort felt comfortable.",
    model: "test-model", artifactId: "artifact-a", artifactHash: "a".repeat(64),
    approvedAt: now.toISOString(), publishedAt: now.toISOString(),
  };
  const review = {
    id: "review-a", athleteId: "athlete-a", activityId, revision: 1, inputFingerprint: "b".repeat(64),
    headline: "Steady recorded effort", assessment: "The recorded distance was 5 km.", nextStep: "Review the next planned session.",
    comparison: { matchState: "none" as const, planId: null, sessionId: null, planVersion: null, sessionTitle: null,
      plannedDurationMinutes: null, actualDurationMinutes: 30, plannedDistanceMeters: null, actualDistanceMeters: 5000,
      plannedIntensityRpe: null, actualPerceivedEffort: null, interpretation: "No applicable plan session." },
    evidence: [], limitations: [], generatedAt: now.toISOString(), publishedAt: now.toISOString(),
    model: "test-model", promptVersion: "test.v1", provenance: "legacy_combined" as const,
  };
  for (const populated of [false, true]) {
    const calls: Array<[string, string, string]> = [];
    const data = {
      activityId,
      coachFeedback: { activityId, status: populated ? "ready" as const : "not_requested" as const,
        review: populated ? review : null, requestId: populated ? "request-a" : null,
        updatedAt: populated ? now.toISOString() : null, readRevision: populated ? 1 : null },
      athleteFeedback: populated ? athleteFeedback : null,
      legacyReviews: populated ? [review] : [],
    };
    const composition = {
      activityReviews: {
        get: async (scope: { athleteId: string }, id: string) => { calls.push(["coach", scope.athleteId, id]); return data.coachFeedback; },
        listForActivity: async (scope: { athleteId: string }, id: string) => { calls.push(["legacy", scope.athleteId, id]); return data.legacyReviews; },
      },
      athleteFeedback: {
        get: async (scope: { athleteId: string }, id: string) => { calls.push(["athlete", scope.athleteId, id]); return data.athleteFeedback; },
      },
    } as unknown as CloudReadComposition;
    const response = await handleCloudActivityFeedback(security, "%61ctivity-a", () => composition);
    assert.equal(response.status, 200);
    assert.deepEqual(activityFeedbackResponseSchema.parse(await response.clone().json()), { data });
    assert.deepEqual(await readActivityFeedbackResponse(response), data);
    assert.deepEqual(calls.sort(), [["athlete", "athlete-a", activityId], ["coach", "athlete-a", activityId], ["legacy", "athlete-a", activityId]]);
  }
});

const parsedPlan = trainingPlanSchema.parse({
  id: "plan-a", athleteId: "athlete-a", goalId: "goal-a", goalRevision: 1, routineRevision: 1,
  version: 1, revision: 2, startsOn: "2026-08-10", endsOn: "2026-08-16", timezone: "Africa/Johannesburg",
  weeklyStructure: [{ weekStartsOn: "2026-08-10", focus: "Synthetic week", sessionIds: ["run-a"] }],
  workouts: [{ id: "run-a", kind: "run", scheduledDate: "2026-08-10", title: "Easy run", purpose: "Aerobic base", prescription: "Run easily for 30 minutes.", cautions: [], durationMinutes: 30 }],
  contextArtifactId: "context-a", createdAt: "2026-08-09T08:00:00.000Z",
  approval: { goalRationale: "Synthetic rationale", rationale: "Synthetic rationale", summary: "Synthetic plan", assumptions: [], cautions: [], sourceHistoryFingerprint: "a".repeat(64), contentHash: "b".repeat(64) },
  status: "active", activatedAt: "2026-08-09T09:00:00.000Z", activatedBy: "user",
});
if (parsedPlan.status !== "active") throw new Error("Expected an active plan fixture");
const plan = parsedPlan;
const { activatedAt: _activatedAt, activatedBy: _activatedBy, ...activePlanBody } = plan;
const retiredPlan = trainingPlanSchema.parse({
  ...activePlanBody,
  revision: 3,
  status: "retired",
  retiredAt: "2026-08-10T07:00:00.000Z",
});

test("cloud read handlers pass the authenticated athlete scope to every repository", async () => {
  const scopes: string[] = [];
  const composition = fakeComposition(scopes);
  const getComposition = () => composition;

  const activities = await handleCloudActivities(security, new Request("http://localhost/api/v1/activities?limit=20"), getComposition);
  const changes = await handleCloudSyncChanges(security, new Request("http://localhost/api/v1/sync/changes?limit=20"), getComposition);
  const status = await handleCloudOnlineStatus(security, new Request("http://localhost/api/v1/sync/status"), getComposition, () => now);
  const active = await handleCloudActivePlan(security, new Request("http://localhost/api/v1/coaching/plans/active"), getComposition);
  const history = await handleCloudPlanHistory(security, new Request("http://localhost/api/v1/coaching/plans/history"), getComposition);
  const version = await handleCloudPlan(security, "plan-a", getComposition);

  assert.equal((await activities.json()).data.items[0].athleteId, "athlete-a");
  assert.equal((await changes.json()).data.hasMore, false);
  assert.equal((await status.json()).data.athleteId, "athlete-a");
  assert.equal((await active.json()).data.id, "plan-a");
  assert.equal((await history.json()).data.plans.length, 1);
  assert.equal((await version.json()).data.plan.athleteId, "athlete-a");
  assert.deepEqual(new Set(scopes), new Set(["athlete-a"]));
});

test("cloud Calendar and Today work from approved structured data with no local service", async () => {
  const composition = fakeComposition([]);
  const getComposition = () => composition;
  const calendar = await handleCloudCalendar(
    security,
    new Request("http://localhost/api/v1/coaching/calendar?from=2026-08-10&to=2026-08-16"),
    getComposition,
  );
  const today = await handleCloudToday(
    security,
    new Request("http://localhost/api/v1/coaching/today?date=2026-08-10"),
    getComposition,
    () => now,
  );
  const calendarBody = await calendar.json();
  const todayBody = await today.json();
  assert.equal(calendarBody.data.sessions[0].id, "run-a");
  assert.equal(calendarBody.data.activities[0].id, "activity-a");
  assert.deepEqual(calendarBody.data.historicalSessions, []);
  assert.equal(todayBody.data.state, "upcoming");
  assert.equal(todayBody.data.todayScheduleKind, "prescribed_session");
  assert.equal(todayBody.data.nextWorkout, null);
  assert.equal(todayBody.data.source, "fallback");
  const serialized = JSON.stringify({ calendarBody, todayBody });
  assert.doesNotMatch(serialized, /vault|relativePath|storageKey|credential|refreshToken/u);
  assert.doesNotMatch(serialized, /reviewed by AI|adapted online/u);

  composition.coaching.listHistory = async () => [plan, retiredPlan];
  const withHistory = await handleCloudCalendar(
    security,
    new Request("http://localhost/api/v1/coaching/calendar?from=2026-08-10&to=2026-08-16"),
    getComposition,
  );
  const withHistoryBody = await withHistory.json();
  assert.deepEqual(withHistoryBody.data.historicalSessions, []);
});

test("cloud Today uses the plan timezone and effective next non-rest session", async () => {
  const composition = fakeComposition([]);
  const amendedSession: CloudCalendarSession = {
    id: "amended-run",
    kind: "run",
    scheduledDate: "2026-08-12",
    prescribedDate: "2026-08-12",
    effectiveDate: "2026-08-12",
    originalDate: "2026-08-12",
    title: "Amended easy run",
    purpose: "Keep the easy rhythm.",
    prescription: "Run easily for 25 minutes.",
    cautions: [],
    durationMinutes: 25,
    status: "upcoming",
    revision: 2,
    warnings: [],
    amendments: [{
      id: "amendment-cloud-run",
      planId: plan.id,
      sessionId: "amended-run",
      operation: "amend",
      actor: "owner-a",
      changedAt: "2026-08-10T06:00:00.000Z",
      reason: "Synthetic availability change",
      changedFields: ["prescription"],
      before: { prescription: "Run easily for 40 minutes." },
      after: { prescription: "Run easily for 25 minutes." },
      expectedRevision: 1,
      resultingRevision: 2,
    }],
  };
  const sessions: CloudCalendarSession[] = [
    {
      ...amendedSession,
      id: "rest-today",
      kind: "rest",
      scheduledDate: "2026-08-10",
      prescribedDate: "2026-08-10",
      effectiveDate: "2026-08-10",
      originalDate: "2026-08-10",
      title: "Approved recovery day",
      prescription: "Rest.",
      durationMinutes: 0,
      amendments: [],
    },
    {
      ...amendedSession,
      id: "skipped-run",
      scheduledDate: "2026-08-11",
      prescribedDate: "2026-08-11",
      effectiveDate: "2026-08-11",
      originalDate: "2026-08-11",
      title: "Skipped run",
      status: "skipped",
      amendments: [],
    },
    amendedSession,
    {
      ...amendedSession,
      id: "moved-run",
      scheduledDate: "2026-08-14",
      prescribedDate: "2026-08-13",
      effectiveDate: "2026-08-14",
      originalDate: "2026-08-13",
      title: "Moved run",
      amendments: [],
    },
  ];
  const cloudPlan = trainingPlanSchema.parse({
    ...plan,
    weeklyStructure: [{ weekStartsOn: "2026-08-10", focus: "Synthetic effective week", sessionIds: sessions.map((session) => session.id) }],
    workouts: sessions.map((session) => ({
      id: session.id,
      kind: session.kind,
      scheduledDate: session.prescribedDate,
      ...(session.startTime ? { startTime: session.startTime } : {}),
      title: session.title,
      purpose: session.purpose,
      prescription: session.prescription,
      cautions: session.cautions,
      durationMinutes: session.durationMinutes,
    })),
  });
  composition.coaching.getActivePlan = async () => cloudPlan;
  composition.calendarSessions.listActiveCalendar = async () => sessions;

  const current = await handleCloudToday(
    security,
    new Request("http://localhost/api/v1/coaching/today"),
    () => composition,
    () => new Date("2026-08-09T22:30:00.000Z"),
  );
  const currentBody = (await current.json()).data;
  assert.equal(currentBody.date, "2026-08-10", "the plan timezone determines the local date at a UTC boundary");
  assert.equal(currentBody.todayScheduleKind, "prescribed_rest");
  assert.equal(currentBody.nextWorkout.id, "amended-run");
  assert.equal(currentBody.nextWorkout.prescription, "Run easily for 25 minutes.");

  const amendedDay = await handleCloudToday(
    security,
    new Request("http://localhost/api/v1/coaching/today?date=2026-08-12"),
    () => composition,
    () => now,
  );
  const amendedBody = (await amendedDay.json()).data;
  assert.equal(amendedBody.session.title, "Amended easy run");
  assert.equal(amendedBody.nextWorkout.id, "moved-run");
  assert.equal(amendedBody.nextWorkout.scheduledDate, "2026-08-14", "Today follows the moved effective date");

  const afterLastSession = await handleCloudToday(
    security,
    new Request("http://localhost/api/v1/coaching/today?date=2026-08-15"),
    () => composition,
    () => now,
  );
  const afterLastBody = (await afterLastSession.json()).data;
  assert.equal(afterLastBody.todayScheduleKind, "unscheduled");
  assert.equal(afterLastBody.nextWorkout, null);
});

test("active cloud goal-context read distinguishes pending, ready, and no-active-plan states", async () => {
  const scopes: string[] = [];
  const composition = fakeComposition(scopes);
  const getComposition = () => composition;
  const pending = await handleCloudActiveGoalContext(security, getComposition);
  assert.equal((await pending.json()).data.context.state, "projection_pending");

  composition.goalContexts.findForPlan = async (scope) => {
    scopes.push(scope.athleteId);
    return {
      goal: {
        id: "goal-athlete-a", athleteId: "athlete-a", revision: 2, title: "Marathon target",
        why: "Synthetic approved goal", target: { kind: "performance", distanceMeters: 42_195, targetDate: "2026-11-01", targetTimeSeconds: 14_400 },
      },
      milestones: [{ id: "half-a", title: "Half marathon", distanceMeters: 21_097.5, targetDate: "2026-10-01", targetTimeSeconds: 7_200 }],
      contextHash: "d".repeat(64), publishedAt: "2026-08-10T08:00:00.000Z",
    };
  };
  const ready = await handleCloudActiveGoalContext(security, getComposition);
  const readyContext = (await ready.json()).data.context;
  assert.equal(readyContext.state, "ready");
  assert.equal(readyContext.goal.title, "Marathon target");
  assert.equal(readyContext.milestones[0].title, "Half marathon");
  assert.equal(readyContext.projection.contextHash, "d".repeat(64));

  composition.coaching.getActivePlan = async (scope) => { scopes.push(scope.athleteId); return null; };
  const none = await handleCloudActiveGoalContext(security, getComposition);
  assert.equal((await none.json()).data.context.state, "no_active_plan");
  assert.deepEqual(new Set(scopes), new Set(["athlete-a"]));
});

test("cloud Calendar preserves the approved schedule when supplemental history or activities fail", async () => {
  const composition = fakeComposition([]);
  composition.coaching.listHistory = async () => { throw new Error("synthetic plan-history outage"); };
  composition.activities.list = async () => { throw new Error("synthetic activity outage"); };
  const calendar = await handleCloudCalendar(
    security,
    new Request("http://localhost/api/v1/coaching/calendar?from=2026-08-10&to=2026-08-16"),
    () => composition,
  );
  const body = await calendar.json();

  assert.equal(calendar.status, 200);
  assert.equal(body.data.sessions[0].id, "run-a");
  assert.deepEqual(body.data.historicalSessions, []);
  assert.deepEqual(body.data.activities, []);
  assert.equal(body.data.activitiesReadStatus, "unavailable");
});

test("cloud Calendar falls back to the approved plan when the effective session projection is unavailable", async () => {
  const composition = fakeComposition([]);
  composition.calendarSessions.listActiveCalendar = async () => { throw new Error("synthetic calendar projection outage"); };
  const calendar = await handleCloudCalendar(
    security,
    new Request("http://localhost/api/v1/coaching/calendar?from=2026-08-10&to=2026-08-16"),
    () => composition,
  );
  const body = await calendar.json();

  assert.equal(calendar.status, 200);
  assert.equal(body.data.sessions[0].id, "run-a");
  assert.equal(body.data.sessions[0].effectiveDate, "2026-08-10");
  assert.match(body.data.sessions[0].warnings[0], /approved plan source/u);
});

test("cloud Calendar recovers from an invalid effective session projection response", async () => {
  const composition = fakeComposition([]);
  composition.calendarSessions.listActiveCalendar = async () => [{
    ...plan.workouts[0],
    prescribedDate: plan.workouts[0].scheduledDate,
    effectiveDate: plan.workouts[0].scheduledDate,
    originalDate: plan.workouts[0].scheduledDate,
    status: "upcoming" as const,
    revision: 0,
    warnings: [],
    amendments: [],
  }];
  const calendar = await handleCloudCalendar(
    security,
    new Request("http://localhost/api/v1/coaching/calendar?from=2026-08-10&to=2026-08-16"),
    () => composition,
  );
  const body = await calendar.json();

  assert.equal(calendar.status, 200);
  assert.equal(body.data.sessions[0].id, "run-a");
  assert.match(body.data.sessions[0].warnings[0], /approved plan source/u);
});

test("cloud coaching handlers reject invalid dates and missing foreign resources without disclosure", async () => {
  const composition = fakeComposition([]);
  const getComposition = () => composition;
  await assert.rejects(
    () => handleCloudCalendar(security, new Request("http://localhost/api/v1/coaching/calendar?from=bad&to=2026-08-16"), getComposition),
    (error: unknown) => error instanceof ApiHttpError && error.status === 400 && error.code === "VALIDATION_ERROR",
  );
  await assert.rejects(
    () => handleCloudPlan(security, "plan-b", getComposition),
    (error: unknown) => error instanceof ApiHttpError && error.status === 404 && error.code === "NOT_FOUND",
  );
});

test("cloud plan activation is owner-scoped, validates optimistic state, and maps conflicts", async () => {
  const scopes: string[] = [];
  const composition = fakeComposition(scopes);
  const response = await handleCloudPlanActivation(
    ownerSecurity,
    "plan-a",
    new Request("http://localhost/api/v1/coaching/plans/plan-a/activate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedActivePlanId: "plan-b" }),
    }),
    () => composition,
  );
  assert.equal((await response.json()).data.activePlan.id, "plan-a");
  assert.deepEqual(scopes, ["athlete-a"]);

  const conflicting = fakeComposition([]);
  conflicting.planActivation.activate = async () => {
    throw new TrainingPlanActivationError("PLAN_ACTIVATION_CONFLICT", "conflict");
  };
  await assert.rejects(
    () => handleCloudPlanActivation(
      ownerSecurity,
      "plan-a",
      new Request("http://localhost/api/v1/coaching/plans/plan-a/activate", {
        method: "POST",
        body: JSON.stringify({ expectedActivePlanId: "plan-b" }),
      }),
      () => conflicting,
    ),
    (error: unknown) => error instanceof ApiHttpError && error.status === 409 && error.code === "CONFLICT",
  );
});

test("cloud session amendment handlers require a reason and pass owner-scoped optimistic writes", async () => {
  const scopes: string[] = [];
  const composition = fakeComposition(scopes);
  const response = await handleCloudSessionAmendment(
    ownerSecurity,
    "run-a",
    new Request("http://localhost/api/v1/coaching/calendar/sessions/run-a/amendments", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "browser-edit-1" },
      body: JSON.stringify({ operation: "amend", expectedRevision: 2, reason: "Work travel", changes: { durationMinutes: 25 } }),
    }),
    () => composition,
  );
  assert.equal(response.status, 201);
  assert.equal((await response.json()).data.amendment.reason, "Work travel");
  const history = await handleCloudSessionAmendmentHistory(ownerSecurity, "run-a", () => composition);
  assert.equal((await history.json()).data.amendments[0].reason, "Work travel");
  assert.deepEqual(scopes, ["athlete-a", "athlete-a"]);

  await assert.rejects(
    () => handleCloudSessionAmendment(
      ownerSecurity,
      "run-a",
      new Request("http://localhost/api/v1/coaching/calendar/sessions/run-a/amendments", {
        method: "POST", body: JSON.stringify({ operation: "skip", expectedRevision: 2 }),
      }),
      () => composition,
    ),
    (error: unknown) => error instanceof ApiHttpError && error.status === 400 && error.code === "VALIDATION_ERROR",
  );
});

test("cloud coaching review context is owner-scoped and retains structured amendment reasons", async () => {
  const scopes: string[] = [];
  const composition = fakeComposition(scopes);
  const response = await handleCloudCoachingReviewContext(ownerSecurity, () => composition);
  const context = (await response.json()).data.context;
  assert.equal(context.schema, "coaching-review-context.v1");
  assert.equal(context.futureSessions[0].amendments[0].reason, "Work travel");
  assert.equal(context.futureSessions[0].amendments[0].actorKind, "user");
  assert.deepEqual(scopes, ["athlete-a"]);
});

test("cloud session amendment conflicts return a reload-and-review response", async () => {
  const composition = fakeComposition([]);
  composition.calendarSessions.amend = async () => {
    throw new CalendarSessionAmendmentError(
      "REVISION_CONFLICT",
      "The session changed; reload before editing again",
    );
  };

  await assert.rejects(
    () => handleCloudSessionAmendment(
      ownerSecurity,
      "run-a",
      new Request("http://localhost/api/v1/coaching/calendar/sessions/run-a/amendments", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "browser-conflict-1" },
        body: JSON.stringify({ operation: "skip", expectedRevision: 2, reason: "Recovery day" }),
      }),
      () => composition,
    ),
    (error: unknown) => error instanceof ApiHttpError
      && error.status === 409
      && error.code === "CONFLICT"
      && error.message === "The session changed; reload and review the latest values",
  );
});

function fakeComposition(scopes: string[]): CloudReadComposition {
  const record = (scope: { athleteId: string }) => scopes.push(scope.athleteId);
  const calendarSession = {
    ...plan.workouts[0],
    prescribedDate: plan.workouts[0].scheduledDate,
    effectiveDate: plan.workouts[0].scheduledDate,
    originalDate: plan.workouts[0].scheduledDate,
    status: "upcoming" as const,
    revision: 2,
    warnings: [],
    original: plan.workouts[0],
    amendments: [],
  };
  const amendment = {
    id: "amendment-a", planId: "plan-a", sessionId: "run-a", operation: "amend" as const,
    actor: "owner-a", changedAt: "2026-08-10T06:00:00.000Z", reason: "Work travel",
    changedFields: ["durationMinutes" as const], before: { durationMinutes: 30 }, after: { durationMinutes: 25 },
    expectedRevision: 2, resultingRevision: 3,
  };
  const reviewContext = buildCoachingReviewContext({
    athleteId: "athlete-a",
    generatedAt: "2026-08-10T06:00:00.000Z",
    currentLocalDate: "2026-08-09",
    activePlan: { id: plan.id, version: plan.version, revision: plan.revision, contentHash: plan.approval.contentHash },
    sessions: [{
      id: calendarSession.id,
      prescribed: plan.workouts[0],
      effective: { ...plan.workouts[0], durationMinutes: 25 },
      status: "upcoming",
      revision: 3,
      amendments: [{ ...amendment, actorKind: "user" }],
    }],
  });
  return {
    activities: {
      list: async (scope: { athleteId: string }) => {
        record(scope);
        return {
          items: [{
            id: "activity-a",
            athleteId: scope.athleteId,
            title: "Recorded run",
            occurredAt: "2026-08-10T04:00:00.000Z",
            localOccurredAt: "2026-08-10T06:00:00.000Z",
            sport: "run",
            distanceM: 5000,
            elapsedTimeS: 1800,
            avgPaceSecPerKm: 360,
            elevationGainM: 42,
            hrAvailable: false,
            cadenceAvailable: false,
          }],
        };
      },
      findById: async () => null,
    },
    dashboard: { getOverview: async () => ({ fetchStatus: "empty", reason: "No data" }) },
    changes: {
      list: async (scope: { athleteId: string }) => {
        record(scope);
        return { changes: [], nextCursor: null, hasMore: false };
      },
    },
    status: {
      getFacts: async (scope: { athleteId: string }) => {
        record(scope);
        return {
          athleteId: scope.athleteId,
          provider: { displayStatus: "connected", connectedAt: "2026-08-01T00:00:00.000Z", lastProviderContactAt: "2026-08-10T05:00:00.000Z" },
          ingestion: { lastEventAt: "2026-08-10T05:00:00.000Z", lastCanonicalUpdateAt: "2026-08-10T05:01:00.000Z", pendingJobs: 0, failedJobs: 0 },
          latestActivityAt: "2026-08-10T04:00:00.000Z",
          device: null,
          secondBrain: null,
        };
      },
    },
    coaching: {
      getActivePlan: async (scope: { athleteId: string }) => { record(scope); return scope.athleteId === "athlete-a" ? plan : null; },
      listHistory: async (scope: { athleteId: string }) => { record(scope); return scope.athleteId === "athlete-a" ? [plan] : []; },
      findPlan: async (scope: { athleteId: string }, planId: string) => { record(scope); return scope.athleteId === "athlete-a" && planId === plan.id ? plan : null; },
    },
    goalContexts: {
      findForPlan: async (scope: { athleteId: string }) => { record(scope); return null; },
    },
    calendarSessions: {
      listActiveCalendar: async (scope: { athleteId: string }, range: { from: string; to: string }) => {
        record(scope);
        return calendarSession.effectiveDate >= range.from && calendarSession.effectiveDate <= range.to ? [calendarSession] : [];
      },
      amend: async (scope: { athleteId: string }, sessionId: string, input: { reason: string }) => {
        record(scope);
        assert.equal(sessionId, "run-a");
        assert.equal(input.reason, "Work travel");
        return { session: { ...calendarSession, durationMinutes: 25, revision: 3, amendments: [amendment] }, amendment, reused: false };
      },
      listHistory: async (scope: { athleteId: string }, sessionId: string) => {
        record(scope);
        assert.equal(sessionId, "run-a");
        return [amendment];
      },
      getReviewContext: async (scope: { athleteId: string }) => {
        record(scope);
        return reviewContext;
      },
    },
    planActivation: {
      activate: async (scope: { athleteId: string }, planId: string, expectedActivePlanId: string | null) => {
        record(scope);
        assert.equal(planId, "plan-a");
        assert.equal(expectedActivePlanId, "plan-b");
        return { activePlan: plan, retiredPlan, reused: false };
      },
    },
  } as unknown as CloudReadComposition;
}

test("week purposes are owner-only append-only overrides scoped to the active plan version", async () => {
  if (!ownerSecurity.actor || !security.actor) throw new Error("Missing test actor");
  const scope = athleteScopeFor(ownerSecurity.actor);
  const rows: Record<string, unknown>[] = [];
  let owner = true;
  const tx = {
    athleteAccess: { findFirst: () => owner ? { id: "owner" } : null },
    trainingPlanProjection: { findMany: () => [{
      athleteId: plan.athleteId, planId: plan.id, planVersion: plan.version, planStatus: plan.status,
      active: true, contentHash: plan.approval.contentHash, plan,
    }] },
    weekPurpose: {
      findFirst: () => rows.at(-1),
      findMany: () => [...rows].reverse(),
      create: ({ data }: { data: Record<string, unknown> }) => { rows.push(data); return data; },
    },
  };
  const db = { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as NonNullable<Parameters<typeof saveCalendarPurpose>[2]>;
  const edit = weekEditSchema.parse({ planId: plan.id, planVersion: 1, monday: "2026-08-10", purpose: "  Edited focus  ", revision: 0 });
  assert.equal(weekEditSchema.safeParse({ ...edit, purpose: "two\nlines" }).success, false);
  await assert.rejects(saveCalendarPurpose(athleteScopeFor(security.actor), edit, db), { status: 403 });
  owner = false;
  await assert.rejects(saveCalendarPurpose(scope, edit, db), { status: 403 });
  owner = true;
  for (const change of [{ planId: "other" }, { planVersion: 2 }, { monday: "2026-08-17" }])
    await assert.rejects(saveCalendarPurpose(scope, { ...edit, ...change }, db), { status: 409 });
  await saveCalendarPurpose(scope, edit, db);
  await assert.rejects(saveCalendarPurpose(scope, edit, db), { status: 409 });
  assert.equal((await readWeekPurposes(scope, plan, db))[0].purpose, "Edited focus");
  await saveCalendarPurpose(scope, { ...edit, revision: 1, purpose: null }, db);
  assert.deepEqual((await readWeekPurposes(scope, plan, db))[0], {
    monday: edit.monday, focus: "Synthetic week", purpose: null, revision: 2, editable: true,
  });
  assert.equal(rows.length, 2);
});

test("month focus is nullable, owner-only and isolated from approved weeks and other versions", async () => {
  if (!ownerSecurity.actor || !security.actor) throw new Error("Missing test actor");
  const scope = athleteScopeFor(ownerSecurity.actor);
  let owner = true;
  const rows: Record<string, unknown>[] = [];
  const tx = {
    athleteAccess: { findFirst: () => owner ? { id: "owner" } : null },
    trainingPlanProjection: { findMany: () => [{
      athleteId: plan.athleteId, planId: plan.id, planVersion: plan.version, planStatus: plan.status,
      active: true, contentHash: plan.approval.contentHash, plan,
    }] },
    monthPurpose: {
      findFirst: () => rows.at(-1),
      findMany: ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { athleteId: plan.athleteId, planId: plan.id, planVersion: plan.version });
        return rows.slice(-1);
      },
      create: ({ data }: { data: Record<string, unknown> }) => { rows.push(data); return data; },
    },
  };
  const db = { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as NonNullable<Parameters<typeof saveCalendarPurpose>[2]>;
  const edit = { planId: plan.id, planVersion: 1, month: "2026-08", purpose: "Test month", revision: 0 };
  assert.deepEqual(calendarPurposeEditSchema.parse(edit), edit);
  for (const change of [{ month: "2026-00" }, { month: "2026-13" }, { monday: "2026-08-10" }, { purpose: "two\nlines" }])
    assert.equal(calendarPurposeEditSchema.safeParse({ ...edit, ...change }).success, false);
  await assert.rejects(saveCalendarPurpose(athleteScopeFor(security.actor), edit, db), { status: 403 });
  owner = false;
  assert.equal((await readMonthContext(scope, plan, db)).editable, false);
  await assert.rejects(saveCalendarPurpose(scope, edit, db), { status: 403 });
  owner = true;
  for (const change of [{ planId: "other" }, { planVersion: 2 }, { month: "2026-07" }, { month: "2026-09" }])
    await assert.rejects(saveCalendarPurpose(scope, { ...edit, ...change }, db), { status: 409 });
  await saveCalendarPurpose(scope, edit, db);
  await assert.rejects(saveCalendarPurpose(scope, edit, db), { status: 409 });
  assert.equal((await readMonthContext(scope, plan, db)).purposes[0].purpose, "Test month");
  await saveCalendarPurpose(scope, { ...edit, revision: 1, purpose: null }, db);
  assert.equal((await readMonthContext(scope, plan, db)).purposes[0].purpose, null);
  assert.equal(rows.length, 2);
  assert.equal(plan.weeklyStructure[0].focus, "Synthetic week");
});

test("authenticated activity detail delivers only the active athlete's weighted benchmarks to the client", async () => {
  const row = { id: "run-a", athleteId: "athlete-a", sport: "run", sourceType: "strava",
    occurredAt: now, endedAt: now, createdAt: now, elapsedTimeS: 1800, distanceM: 5000,
    avgPaceSecPerKm: 360, elevationGainM: 50, elevationLossM: 20, dedupeHash: "synthetic" };
  const activities = new PrismaCloudActivityRepository({ prisma: { activity: {
    findFirst: async ({ where }: { where: typeof row }) => where.athleteId === row.athleteId && where.id === row.id ? row : null,
    findMany: async () => [
      { ...row, id: "old", occurredAt: new Date("2026-07-31T06:00:00Z") },
      { ...row, id: "flat", occurredAt: new Date("2026-08-01T06:00:00Z"), elevationGainM: 0, distanceM: 3000 },
      { ...row, id: "other", occurredAt: new Date("2026-08-02T06:00:00Z"), athleteId: "athlete-b" },
    ],
  } } });
  const compose = () => ({ activities } as CloudReadComposition);
  const response = await handleCloudActivity(ownerSecurity, row.id, compose);
  const data = await readActivityDetailResponse(response);
  assert.deepEqual(data.activity.elevationHistory?.[0], { months: 1, count: 2, average: 6.25 });
  await assert.rejects(handleCloudActivity(ownerSecurity, "missing", compose), /not found/);
});
