import type { Prisma } from "@prisma/client";
import { athleteScopeFor, type AthleteScope } from "../../../../packages/core/src/contracts/auth.ts";
import { AthleteJournalConflictError, PrismaAthleteJournalRepository } from "../../../../packages/db/src/cloud/index.js";
import { getCloudPrismaClient } from "../../../../packages/db/src/cloud/prisma-client.js";
import { runDecision, runInbox, type RunDecision } from "../run-check-in.ts";
import { ApiHttpError, success } from "./api-response.ts";
import type { SensitiveRouteContext } from "./route-security.ts";

const forbidden = () => new ApiHttpError(403, "FORBIDDEN", "Owner session required.");
const conflict = () => new ApiHttpError(409, "CONFLICT", "This check-in changed. Refresh before continuing.");
const invalid = () => new ApiHttpError(400, "VALIDATION_ERROR", "Invalid run feedback.");

export async function checkInTransaction(db: Prisma.TransactionClient, scope: AthleteScope, decision?: RunDecision, current?: string) {
  const { actor, athleteId } = scope;
  const owner = { userId: actor.userId, athleteId };
  if (actor.credentialKind !== "session" || actor.activeAthleteId !== athleteId ||
    !actor.permittedAthleteIds.includes(athleteId) ||
    !await db.athleteAccess.findFirst({ where: { ...owner, role: "owner" }, select: { id: true } })) throw forbidden();

  const where: Prisma.PendingRunCheckInWhereInput = {
    ...owner, activity: { deletedAt: null, sport: { in: ["run", "trail_run", "treadmill_run"] },
      activityReflections: { none: {} } },
  };
  if (decision) {
    // Claim this exact run, never whichever run happens to be first now.
    // A failed journal write rolls the claim back in the same transaction.
    const { count } = await db.pendingRunCheckIn.deleteMany({ where: { ...where, activityId: decision.activityId } });
    if (!count) throw conflict();
    if (decision.action === "save") {
      const journal = new PrismaAthleteJournalRepository({ prisma: db });
      const saved = await journal.saveReflection(scope, decision.activityId, {
        expectedRevision: 0, type: null, sections: [],
        answers: {
          ...(decision.overallRpe && { overallRpe: decision.overallRpe }),
          ...(decision.contextNotes && { contextNotes: decision.contextNotes }),
        },
      });
      if (!saved) throw conflict();
    }
  }
  // Keep an in-progress draft attached to its run if an older import arrives.
  const pinned = current && !decision && await db.pendingRunCheckIn.findFirst({
    where: { ...where, activityId: current }, select: { activityId: true },
  });
  const first = await db.pendingRunCheckIn.findFirst({
    where: pinned ? { ...where, activityId: pinned.activityId } : where,
    orderBy: [{ activity: { occurredAt: "asc" } }, { activityId: "asc" }],
    select: { activity: { select: { id: true, title: true, occurredAt: true, localOccurredAt: true,
      distanceM: true, elapsedTimeS: true, avgPaceSecPerKm: true } } },
  });
  if (!first) return { remaining: 0, run: null };
  const a = first.activity;
  return runInbox.parse({
    remaining: await db.pendingRunCheckIn.count({ where }),
    run: { ...a, occurredAt: a.occurredAt.toISOString(), distanceM: Number(a.distanceM), avgPaceSecPerKm: Number(a.avgPaceSecPerKm) },
  });
}

export async function runCheckInRequest(security: SensitiveRouteContext, request: Request) {
  if (security.mode !== "authenticated" || security.actor.credentialKind !== "session") throw forbidden();
  const scope = athleteScopeFor(security.actor);
  // A tab left open across an account switch cannot operate on the new owner.
  if (request.headers.get("x-run-scope") !== encodeURIComponent(JSON.stringify([scope.actor.userId, scope.athleteId]))) throw forbidden();
  const current = new URL(request.url).searchParams.get("current") ?? undefined;
  if (current && current.length > 128) throw invalid();
  let change: RunDecision | undefined;
  if (request.method === "PUT") {
    if (request.headers.get("origin") !== new URL(process.env.AUTH_URL || request.url).origin) throw forbidden();
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      Number(request.headers.get("content-length")) > 4096) throw invalid();
    const parsed = runDecision.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw invalid();
    change = parsed.data;
  }
  try {
    const data = await getCloudPrismaClient().$transaction(
      db => checkInTransaction(db, scope, change, current), { isolationLevel: "Serializable" });
    const response = success(data);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    if (error instanceof AthleteJournalConflictError || ["P2002", "P2034"].includes((error as { code?: string }).code ?? "")) throw conflict();
    throw error;
  }
}
