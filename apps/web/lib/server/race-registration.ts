import type { Prisma } from "@prisma/client";
import { athleteScopeFor, type AthleteScope } from "../../../../packages/core/src/contracts/auth.ts";
import { plannedWorkoutSchema } from "../../../../packages/core/src/contracts/coaching.ts";
import { PrismaCloudCoachingRepository, createTrainingPlanGoalContextReader } from "../../../../packages/db/src/cloud/index.js";
import { getCloudPrismaClient } from "../../../../packages/db/src/cloud/prisma-client.js";
import { emptyRegistration, parseRaces, raceWorkouts, registrationInput, type RegistrationInput } from "../race-registration.ts";
import { ApiHttpError, success } from "./api-response.ts";
import type { SensitiveRouteContext } from "./route-security.ts";

const forbidden = () => new ApiHttpError(403, "FORBIDDEN", "A signed-in owner is required.");
const conflict = () => new ApiHttpError(409, "CONFLICT", "The race changed. Reload and try again.");
const invalid = () => new ApiHttpError(400, "VALIDATION_ERROR", "Check the race link and opening date.");

export async function registrationTransaction(
  db: Prisma.TransactionClient, scope: AthleteScope, change?: RegistrationInput,
) {
  const { actor, athleteId } = scope;
  const owner = { userId: actor.userId, athleteId };
  if (actor.credentialKind !== "session" || actor.activeAthleteId !== athleteId ||
    !actor.permittedAthleteIds.includes(athleteId) ||
    !(await db.athleteAccess.findFirst({ where: { ...owner, role: "owner" }, select: { id: true } }))) throw forbidden();

  const plan = await new PrismaCloudCoachingRepository({ prisma: db }).getActivePlan(scope);
  if (!plan || (change && change.planId !== plan.id)) {
    if (change) throw conflict();
    return [];
  }
  const context = await createTrainingPlanGoalContextReader({ prisma: db }).findForPlan(scope, plan);
  const target = context?.goal?.target;
  const detected = raceWorkouts(plan.workouts, [
    ...(context?.milestones ?? plan.milestones ?? []),
    ...(target?.kind === "performance" && target.eventName ? [target] : []),
  ]);
  const where = { ...owner, planId: plan.id };
  const rows = await db.raceRegistration.findMany({
    where, select: { sessionId: true, organised: true, raceName: true, paid: true,
      url: true, registered: true, opensOn: true, remind: true, revision: true },
  });
  const saved = new Map(rows.map(row => [row.sessionId, row]));
  const inferred = new Set(detected.map(run => run.id));
  // Keep reads sparse. Only a write can nominate an additional prescribed run.
  const runs = plan.workouts.filter(w => w.kind === "run" &&
    (inferred.has(w.id) || saved.has(w.id) || w.id === change?.sessionId));
  const projections = await db.calendarSessionProjection.findMany({
    where: { athleteId, planId: plan.id, sessionId: { in: runs.map(w => w.id) } },
    select: { sessionId: true, effectiveSession: true, status: true },
  });
  const races = runs.flatMap((w) => {
    const projection = projections.find(p => p.sessionId === w.id);
    if (projection && ["skipped", "cancelled"].includes(projection.status)) return [];
    const effective = projection ? plannedWorkoutSchema.parse(projection.effectiveSession) : w;
    if (effective.id !== w.id || effective.kind !== "run") return [];
    return [{ planId: plan.id, sessionId: w.id, title: effective.title, date: effective.scheduledDate, prescribedDate: w.scheduledDate }];
  });
  if (change) {
    const { sessionId, registered, opensOn, remind, url, revision } = change;
    const race = races.find(r => r.sessionId === sessionId);
    if (!race) throw conflict();
    if (opensOn && opensOn > race.date) throw invalid();
    if (!inferred.has(sessionId) && !change.raceName) throw invalid();
    // Unmarking changes only the label. The original details remain available for restoration.
    const previous = saved.get(sessionId) ?? emptyRegistration;
    const data = change.organised
      ? { registered, opensOn, remind, url, raceName: change.raceName, paid: change.paid, organised: true, revision: revision + 1 }
      : { ...previous, organised: false, revision: revision + 1 };
    const key = { ...where, sessionId };
    if (!revision) {
      await db.raceRegistration.create({ data: { ...key, ...data } });
    } else {
      const write = await db.raceRegistration.updateMany({ where: { ...key, revision }, data });
      if (write.count !== 1) throw conflict();
    }
    saved.set(sessionId, { ...data, sessionId });
  }
  return parseRaces(races.map(race => ({ ...race, ...(saved.get(race.sessionId) ?? emptyRegistration) })));
}

export async function registrationRequest(security: SensitiveRouteContext, request: Request) {
  if (security.mode !== "authenticated" || security.actor.credentialKind !== "session") throw forbidden();
  const scope = athleteScopeFor(security.actor);
  let change: RegistrationInput | undefined;
  if (request.method === "PUT") {
    if (request.headers.get("origin") !== new URL(process.env.AUTH_URL || request.url).origin) throw forbidden();
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
        Number(request.headers.get("content-length")) > 8192) throw invalid();
    const reader = request.body?.getReader();
    if (!reader) throw invalid();
    let size = 0;
    let body = "";
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) { await reader.cancel(); throw invalid(); }
      body += decoder.decode(value, { stream: true });
    }
    try { change = registrationInput(JSON.parse(body + decoder.decode())) ?? undefined; }
    catch { throw invalid(); }
    if (!change) throw invalid();
  }
  try {
    const data = await getCloudPrismaClient().$transaction(
      (db: Prisma.TransactionClient) => registrationTransaction(db, scope, change),
      { isolationLevel: "Serializable" },
    );
    const response = success(data);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    if (["P2002", "P2034"].includes((error as { code?: string }).code ?? "")) throw conflict();
    throw error;
  }
}
