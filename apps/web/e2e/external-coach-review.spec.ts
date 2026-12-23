import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { trainingPlanSchema } from "../../../packages/core/src/contracts/coaching.ts";

const databaseUrl = "postgresql://fixture@127.0.0.1:38573/postgres";
const athleteId = "racepredictor-e2e-athlete";
const userId = "racepredictor-e2e-owner";
const secondUserId = "racepredictor-e2e-other-owner";
const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

function addDays(date: string, count: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}
function todayInJohannesburg() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en-ZA", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));
}
function nextThursday(date: string) {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  const days = (4 - weekday + 7) % 7 || 7;
  return addDays(date, days);
}

let thursday = "";
let friday = "";
let planId = "";
let planVersion = 0;
let planRevision = 0;
let sessionRevision = 0;
let sessionId = "coach-thursday";

async function seedSyntheticPlan() {
  const today = todayInJohannesburg();
  thursday = nextThursday(today);
  friday = addDays(thursday, 1);
  const saturday = addDays(thursday, 2);
  const planRow = await db.trainingPlanProjection.findFirstOrThrow({
    where: { athleteId, active: true },
    select: { id: true, planId: true, planVersion: true, plan: true },
  });
  const base = trainingPlanSchema.parse(planRow.plan);
  const workouts = [
    { id: sessionId, kind: "run" as const, scheduledDate: thursday, startTime: "06:00", title: "Thursday tempo", purpose: "Controlled quality work.", prescription: "Run the prescribed tempo session.", cautions: [], durationMinutes: 45, distanceMeters: 8_000, intensityRpe: 7 },
    { id: "coach-saturday", kind: "run" as const, scheduledDate: saturday, startTime: "10:00", title: "Saturday long run", purpose: "Build aerobic endurance.", prescription: "Keep the long run controlled.", cautions: [], durationMinutes: 55, distanceMeters: 10_000, intensityRpe: 8 },
  ];
  const weekStart = addDays(thursday, -((new Date(`${thursday}T00:00:00.000Z`).getUTCDay() + 6) % 7));
  const plan = trainingPlanSchema.parse({
    ...base,
    workouts,
    startsOn: addDays(today, -7),
    endsOn: addDays(today, 30),
    weeklyStructure: [{ weekStartsOn: weekStart, focus: "Synthetic proposal review", sessionIds: workouts.map(workout => workout.id) }],
  });
  await db.$transaction(async tx => {
    await tx.pendingRunCheckIn.deleteMany({ where: { userId, athleteId } });
    await tx.externalCoachProposal.deleteMany({ where: { athleteId } });
    await tx.syncChange.deleteMany({ where: { athleteId } });
    await tx.runSessionMatch.deleteMany({ where: { athleteId, planId: planRow.planId } });
    await tx.calendarSessionAmendment.deleteMany({ where: { athleteId, planId: planRow.planId } });
    await tx.calendarSessionProjection.deleteMany({ where: { athleteId, planId: planRow.planId } });
    await tx.trainingPlanProjection.update({ where: { id: planRow.id }, data: { plan } });
    await tx.calendarSessionProjection.createMany({ data: workouts.map(workout => ({
      athleteId, planId: planRow.planId, sessionId: workout.id,
      prescribedSession: workout, effectiveSession: workout,
      status: "upcoming", revision: plan.revision,
    })) });
  });
  planId = plan.id;
  planVersion = plan.version;
  planRevision = plan.revision;
  sessionRevision = plan.revision;
}

async function openReviewFromCoach(page: Page, width: number) {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await page.goto("/dashboard/coach");
  if (width < 600) {
    await page.getByRole("button", { name: "Conversation actions" }).click();
  }
  const reviewLink = page.getByRole("link", { name: "Review a workout proposal" });
  await expect(reviewLink).toBeVisible();
  await reviewLink.click();
  await expect(page).toHaveURL(/\/dashboard\/coach-review$/);
  await expect(page.getByRole("heading", { name: "Review a coaching proposal" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("verified Dot client is not connected");
  await expect(page.getByLabel("Upcoming session")).toContainText("Thursday tempo");
  await expect(page.getByLabel("Proposed date")).toHaveValue(friday);
}
async function createProposal(request: any, baseURL: string, idempotencyKey: string) {
  return request.post("/api/v1/external-coach/proposals", {
    headers: { origin: baseURL, "content-type": "application/json" },
    data: { planId, planVersion, planRevision, sessionId, idempotencyKey,
      edit: { operation: "reschedule", expectedRevision: sessionRevision,
        reason: "Move Thursday to Friday after a synthetic schedule conflict.", date: friday } },
  });
}

test.beforeEach(async () => {
  await seedSyntheticPlan();
});
test.afterAll(async () => {
  await db.$disconnect();
});

test("phone owner review proposes without writing, approves once, and Calendar shows Friday", async ({ page, request, baseURL }) => {
  await openReviewFromCoach(page, 390);
  const contextResponse = await request.get("/api/v1/external-coach/context");
  expect(contextResponse.status()).toBe(200);
  const context = (await contextResponse.json()).data;
  expect(context.plan).toMatchObject({ id: planId, version: planVersion, revision: planRevision });

  const calendarBeforeResponse = await request.get(`/api/v1/external-coach/calendar?from=${thursday}&to=${friday}`);
  expect(calendarBeforeResponse.status()).toBe(200);
  const calendarBefore = (await calendarBeforeResponse.json()).data;
  expect(calendarBefore.sessions.find((session: any) => session.id === sessionId).effectiveDate).toBe(thursday);

  const createResponsePromise = page.waitForResponse(response =>
    response.url().endsWith("/api/v1/external-coach/proposals") && response.request().method() === "POST");
  await expect(page.getByRole("button", { name: "Create proposal" })).toBeDisabled();
  await page.getByLabel("Reason").fill("Move the Thursday tempo session to Friday after a work conflict.");
  await page.getByRole("button", { name: "Create proposal" }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.status()).toBe(200);
  const proposal = (await createResponse.json()).data;
  expect(proposal.status).toBe("pending");
  expect(proposal.afterValues.session.effectiveDate).toBe(friday);
  await expect(page.getByText(/planned session is unchanged until you approve it/)).toBeVisible();
  await expect(page.getByText(/adjacent to the hard session/)).toBeVisible();

  const calendarStillBefore = await request.get(`/api/v1/external-coach/calendar?from=${thursday}&to=${friday}`);
  expect((await calendarStillBefore.json()).data.sessions.find((session: any) => session.id === sessionId).effectiveDate).toBe(thursday);

  await page.getByRole("button", { name: "Approve exact change" }).click();
  await expect(page.getByText(`Thursday tempo is now scheduled for ${dateLabel(friday)}. Home and Calendar have been refreshed.`)).toBeVisible();
  const afterResponse = await request.get(`/api/v1/external-coach/calendar?from=${thursday}&to=${friday}`);
  const moved = (await afterResponse.json()).data.sessions.find((session: any) => session.id === sessionId);
  expect(moved.effectiveDate).toBe(friday);
  expect(moved.revision).toBe(sessionRevision + 1);

  const replay = await request.post(`/api/v1/external-coach/proposals/${proposal.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" },
    data: { decision: "approve" },
  });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).data.reused).toBe(true);
  const afterReplay = await request.get(`/api/v1/external-coach/calendar?from=${thursday}&to=${friday}`);
  expect((await afterReplay.json()).data.sessions.find((session: any) => session.id === sessionId).revision).toBe(sessionRevision + 1);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
});

test("desktop route rejects non-owner and cross-origin writes and validates bounded activity reads", async ({ page, request, baseURL }) => {
  await openReviewFromCoach(page, 1440);
  const connection = await request.get("/api/v1/external-coach/connection");
  expect(connection.status()).toBe(200);
  expect((await connection.json()).data.externalClient).toBe("unverified");

  const activities = await request.get("/api/v1/external-coach/activities?limit=10");
  expect(activities.status()).toBe(200);
  expect((await activities.json()).data.activities.length).toBeLessThanOrEqual(10);
  expect((await request.get("/api/v1/external-coach/activities?limit=11")).status()).toBe(400);

  const plan = await request.get("/api/v1/external-coach/context").then(response => response.json()).then(body => body.data.plan);
  const payload = { planId: plan.id, planVersion: plan.version, planRevision: plan.revision, sessionId,
    idempotencyKey: "external-coach-cross-origin-test-01",
    edit: { operation: "reschedule", expectedRevision: sessionRevision, reason: "Move Thursday to Friday for a schedule conflict.", date: friday } };
  const forbidden = await request.post("/api/v1/external-coach/proposals", {
    headers: { origin: "https://untrusted.example", "content-type": "application/json" }, data: payload,
  });
  expect(forbidden.status()).toBe(403);
  expect((await db.externalCoachProposal.count({ where: { userId, athleteId } }))).toBe(0);

  await db.athleteAccess.update({ where: { userId_athleteId: { userId, athleteId } }, data: { role: "viewer" } });
  try { expect((await request.get("/api/v1/external-coach/connection")).status()).toBe(403); }
  finally { await db.athleteAccess.update({ where: { userId_athleteId: { userId, athleteId } }, data: { role: "owner" } }); }

  const idempotencyKey = "external-coach-create-retry-0001";
  const created = await createProposal(request, baseURL!, idempotencyKey);
  expect(created.status()).toBe(200);
  const proposal = (await created.json()).data;
  const replay = await createProposal(request, baseURL!, idempotencyKey);
  expect(replay.status()).toBe(200);
  expect((await replay.json()).data.id).toBe(proposal.id);
  expect(await db.externalCoachProposal.count({ where: { athleteId, userId, idempotencyKey } })).toBe(1);
  const changedRequest = await request.post("/api/v1/external-coach/proposals", {
    headers: { origin: baseURL!, "content-type": "application/json" },
    data: { planId, planVersion, planRevision, sessionId, idempotencyKey,
      edit: { operation: "reschedule", expectedRevision: sessionRevision, reason: "A different request with the same key.", date: friday } },
  });
  expect(changedRequest.status()).toBe(409);

  await db.user.upsert({ where: { id: secondUserId }, create: { id: secondUserId, email: "racepredictor-e2e-other-owner@example.invalid" }, update: {} });
  await db.athleteAccess.upsert({
    where: { userId_athleteId: { userId: secondUserId, athleteId } },
    create: { userId: secondUserId, athleteId, role: "owner" }, update: { role: "owner" },
  });
  await db.externalCoachProposal.update({ where: { id: proposal.id }, data: { userId: secondUserId } });
  expect((await request.get(`/api/v1/external-coach/proposals/${proposal.id}`)).status()).toBe(404);
  const crossAccountDecision = await request.post(`/api/v1/external-coach/proposals/${proposal.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" }, data: { decision: "approve" },
  });
  expect(crossAccountDecision.status()).toBe(404);
  expect((await db.externalCoachProposal.findUnique({ where: { id: proposal.id } }))?.status).toBe("pending");

  const dimensions = await page.locator("body").evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
});

test("owner approval rejects a proposal after a concurrent session revision", async ({ page, request, baseURL }) => {
  await openReviewFromCoach(page, 1440);
  const created = await createProposal(request, baseURL!, "external-coach-stale-session-0001");
  expect(created.status()).toBe(200);
  const proposal = (await created.json()).data;
  await db.calendarSessionProjection.update({
    where: { athleteId_planId_sessionId: { athleteId, planId, sessionId } },
    data: { revision: sessionRevision + 1 },
  });
  const decision = await request.post(`/api/v1/external-coach/proposals/${proposal.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" }, data: { decision: "approve" },
  });
  expect(decision.status()).toBe(409);
  expect((await db.externalCoachProposal.findUnique({ where: { id: proposal.id } }))?.status).toBe("stale");
  expect((await db.calendarSessionAmendment.count({ where: { athleteId, planId, sessionId } }))).toBe(0);
});

test("owner approval refuses a session completed after proposal creation", async ({ page, request, baseURL }) => {
  await openReviewFromCoach(page, 390);
  const created = await createProposal(request, baseURL!, "external-coach-completed-session-0001");
  expect(created.status()).toBe(200);
  const proposal = (await created.json()).data;
  const occurredAt = new Date(`${todayInJohannesburg()}T06:00:00.000Z`);
  await db.activity.upsert({
    where: { id: "morning" },
    create: {
      id: "morning", athleteId, sourceType: "manual", title: "Synthetic completed run",
      occurredAt, endedAt: new Date(occurredAt.getTime() + 45 * 60_000), elapsedTimeS: 45 * 60,
      movingTimeS: 45 * 60, sport: "run", distanceM: 8_000, avgPaceSecPerKm: 337.5,
      elevationGainM: 0, elevationLossM: 0, dedupeHash: "external-coach-completed-session-morning",
    },
    update: {},
  });
  await db.runSessionMatch.create({ data: { userId, athleteId, activityId: "morning", planId, sessionId } });
  const decision = await request.post(`/api/v1/external-coach/proposals/${proposal.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" }, data: { decision: "approve" },
  });
  expect(decision.status()).toBe(409);
  expect((await db.externalCoachProposal.findUnique({ where: { id: proposal.id } }))?.status).toBe("stale");
  expect((await db.calendarSessionAmendment.count({ where: { athleteId, planId, sessionId } }))).toBe(0);
});

test("rejection and expiry do not amend the planned workout", async ({ page, request, baseURL }) => {
  await openReviewFromCoach(page, 1440);
  const rejectedResponse = await createProposal(request, baseURL!, "external-coach-reject-session-0001");
  const rejected = (await rejectedResponse.json()).data;
  const reject = await request.post(`/api/v1/external-coach/proposals/${rejected.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" }, data: { decision: "reject" },
  });
  expect(reject.status()).toBe(200);
  expect((await reject.json()).data.proposal.status).toBe("rejected");

  const expiredResponse = await createProposal(request, baseURL!, "external-coach-expire-session-0001");
  const expired = (await expiredResponse.json()).data;
  await db.externalCoachProposal.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
  const approveExpired = await request.post(`/api/v1/external-coach/proposals/${expired.id}/decision`, {
    headers: { origin: baseURL!, "content-type": "application/json" }, data: { decision: "approve" },
  });
  expect(approveExpired.status()).toBe(409);
  expect((await db.externalCoachProposal.findUnique({ where: { id: expired.id } }))?.status).toBe("expired");
  expect((await db.calendarSessionProjection.findUnique({ where: { athleteId_planId_sessionId: { athleteId, planId, sessionId } } }))?.revision).toBe(sessionRevision);
  expect((await db.calendarSessionAmendment.count({ where: { athleteId, planId, sessionId } }))).toBe(0);
});
