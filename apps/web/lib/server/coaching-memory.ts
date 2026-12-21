import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getCloudPrismaClient } from "../../../../packages/db/src/cloud/prisma-client.js";
import { PrismaCloudCoachingRepository } from "../../../../packages/db/src/cloud/index.js";
import { plannedWorkoutSchema } from "../../../../packages/core/src/contracts/coaching.ts";
import { activityReflectionAnswersSchema } from "../../../../packages/core/src/contracts/athlete-journal.ts";
import type { AthleteScope } from "../../../../packages/core/src/contracts/auth.ts";
import {
  approvalSchema,
  coachingBriefSchema,
  type Approval,
  type Review,
} from "../../../../packages/core/src/contracts/coaching-memory.ts";
import { ApiHttpError } from "./api-response.ts";

const day = 86400000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const conflict = () =>
  new ApiHttpError(409, "CONFLICT", "Evidence changed or is unavailable. Refresh your review.");
const denied = () => new ApiHttpError(403, "FORBIDDEN", "Owner access required.");

// All evidence and the active plan must agree within the same database snapshot.
async function snapshot(db: Prisma.TransactionClient, scope: AthleteScope, now: Date) {
  const { actor, athleteId } = scope;
  const owner = { userId: actor.userId, athleteId };
  if (
    actor.activeAthleteId !== athleteId ||
    !actor.permittedAthleteIds.includes(athleteId) ||
    !(await db.athleteAccess.findFirst({ where: { ...owner, role: "owner" }, select: { id: true } }))
  )
    throw denied();
  const plan = await new PrismaCloudCoachingRepository({ prisma: db }).getActivePlan(scope);
  const timezone = plan?.timezone ?? "Africa/Johannesburg";
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const localDate = fmt.format(now);
  const projection =
    plan &&
    (await db.trainingPlanProjection.findUniqueOrThrow({
      where: { athleteId_planId: { athleteId, planId: plan.id } },
      select: { publishedAt: true },
    }));
  const rows = plan
    ? await db.calendarSessionProjection.findMany({
        where: { athleteId, planId: plan.id },
        select: { sessionId: true, effectiveSession: true, status: true, revision: true },
      })
    : [];
  const calendar = new Map(rows.map((r) => [r.sessionId, r]));
  const sessions = (plan?.workouts ?? [])
    .flatMap((w) => {
      const r = calendar.get(w.id);
      if (r && ["skipped", "completed", "cancelled"].includes(r.status)) return [];
      const s = r ? plannedWorkoutSchema.parse(r.effectiveSession) : w;
      if (s.id !== w.id) throw conflict();
      if (s.scheduledDate < localDate || s.kind === "rest") return [];
      return [
        {
          id: s.id,
          date: s.scheduledDate,
          kind: s.kind,
          minutes: s.durationMinutes,
          intensityRpe: s.intensityRpe ?? null,
          revision: r?.revision ?? plan!.revision,
          easy: s.kind === "run" && (s.intensityRpe ?? 3) <= 4 && /\b(easy|recovery)\b/i.test(s.title),
        },
      ];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const target = sessions.find((s) => s.easy) ?? null;
  const base = plan
    ? { ...owner, planId: plan.id, planVersion: plan.version, planHash: plan.approval.contentHash }
    : null;
  const saved = base
    ? await db.coachingMemory.findMany({
        where: { ...base, throughDate: { gte: localDate }, supersededAt: null, approvedAt: { lte: now } },
        orderBy: [{ approvedAt: "desc" }, { id: "desc" }],
      })
    : [];
  const select = {
    id: true,
    occurredAt: true,
    sport: true,
    elapsedTimeS: true,
    distanceM: true,
    revisions: {
      where: { athleteId },
      orderBy: { revisionNumber: "desc" },
      take: 1,
      select: { revisionNumber: true },
    },
    activityReflections: {
      where: { athleteId },
      select: { revision: true, activityRevision: true, answers: true },
    },
  } as const;
  const runs = await db.activity.findMany({
    where: {
      athleteId,
      deletedAt: null,
      sport: { in: ["run", "trail_run", "treadmill_run"] },
      occurredAt: { gte: new Date(now.getTime() - 28 * day), lte: now },
    },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: 10,
    select,
  });
  const evidence = saved.length
    ? await db.activity.findMany({
        where: {
          athleteId,
          deletedAt: null,
          id: { in: saved.map((m) => m.activityId) },
          occurredAt: { lte: now },
        },
        select,
      })
    : [];
  const summarize = (a: (typeof runs)[number]) => {
    const revision = a.revisions[0]?.revisionNumber ?? 1;
    const reflection = a.activityReflections.find((r) => r.activityRevision === revision);
    const parsed = activityReflectionAnswersSchema.safeParse(reflection?.answers);
    return {
      id: a.id,
      date: fmt.format(a.occurredAt),
      sport: a.sport,
      metres: Number(a.distanceM),
      seconds: a.elapsedTimeS,
      revision,
      reflectionRevision: parsed.success ? (reflection?.revision ?? null) : null,
      rpe: parsed.data?.overallRpe ?? null,
      expectation: parsed.data?.expectation ?? null,
    };
  };
  const recent = runs.map(summarize);
  const decisions = saved.flatMap((m) => {
    const a = evidence.find((e) => e.id === m.activityId);
    if (!a) return [];
    const ref = summarize(a);
    if (ref.revision !== m.activityRevision || ref.reflectionRevision !== m.reflectionRevision) return [];
    if (
      m.kind === "session" &&
      !sessions.some(
        (s) => s.easy && s.id === m.sessionId && s.revision === m.sessionRevision && s.date === m.throughDate,
      )
    )
      return [];
    if (m.kind === "plan" && m.throughDate !== plan?.endsOn) return [];
    const {
      id,
      kind,
      guidance,
      reason,
      planId,
      planVersion,
      activityId,
      activityRevision,
      reflectionRevision,
      sessionId,
      sessionRevision,
      throughDate,
      supersedesId,
    } = m;
    return [
      {
        id,
        kind,
        guidance,
        reason,
        planId,
        planVersion,
        activityId,
        activityRevision,
        reflectionRevision,
        sessionId,
        sessionRevision,
        throughDate,
        supersedesId,
        approvedAt: m.approvedAt.toISOString(),
      },
    ];
  });
  const sync = await db.providerConnection.findFirst({
    where: { athleteId, status: "connected", lastSyncedAt: { not: null } },
    orderBy: { lastSyncedAt: "desc" },
    select: { lastSyncedAt: true, lastErrorCode: true },
  });
  const last = sync?.lastSyncedAt;
  const brief = coachingBriefSchema.parse({
    localDate,
    timezone,
    plan:
      plan && projection
        ? {
            id: plan.id,
            version: plan.version,
            startsOn: plan.startsOn,
            endsOn: plan.endsOn,
            publishedAt: projection.publishedAt.toISOString(),
          }
        : null,
    upcoming: sessions.filter((s, i) => i < 7 || s.id === target?.id),
    recent,
    decisions,
    freshness: {
      lastSync: last?.toISOString() ?? null,
      status:
        !last || last > now
          ? "unknown"
          : sync?.lastErrorCode || now.getTime() - last.getTime() > day
            ? "stale"
            : "recent",
    },
  });
  const latest = recent[0];
  const suggestion =
    target && latest?.rpe != null && latest.rpe >= 9 && latest.expectation === "harder"
      ? "Keep the next easy session genuinely easy and conversational. Walk if necessary."
      : null;
  const review: Review = {
    brief,
    basis: digest({ base, brief }),
    generatedAt: now.toISOString(),
    target: target?.id ?? null,
    suggestion,
  };
  return { review, latest, target, base };
}
export function readCoachingReview(scope: AthleteScope, now = new Date()) {
  return getCloudPrismaClient().$transaction(async (db) => (await snapshot(db, scope, now)).review, {
    isolationLevel: "RepeatableRead",
  });
}
export async function approveMemory(scope: AthleteScope, body: Approval) {
  if (scope.actor.credentialKind !== "session") throw denied();
  const input = approvalSchema.parse(body);
  return getCloudPrismaClient().$transaction(
    async (db) => {
      const now = new Date();
      const { review, latest, target, base } = await snapshot(db, scope, now);
      const { plan, localDate, decisions } = review.brief;
      if (
        !base ||
        !plan ||
        localDate > plan.endsOn ||
        input.basis !== review.basis ||
        latest?.reflectionRevision == null
      )
        throw conflict();
      const session = input.kind === "session" ? target : null;
      if (input.kind === "session" && !session) throw conflict();
      const prior = decisions.find((d) => d.kind === input.kind && d.sessionId === (session?.id ?? null));
      if ((prior?.id ?? null) !== input.supersedesId) throw conflict();
      if (prior) {
        const result = await db.coachingMemory.updateMany({
          where: { ...base, id: prior.id, supersededAt: null },
          data: { supersededAt: now },
        });
        if (result.count !== 1) throw conflict();
      }
      await db.coachingMemory.create({
        data: {
          ...base,
          kind: input.kind,
          guidance: input.guidance,
          reason: input.reason,
          activityId: latest.id,
          activityRevision: latest.revision,
          reflectionRevision: latest.reflectionRevision,
          sessionId: session?.id ?? null,
          sessionRevision: session?.revision ?? null,
          throughDate: session?.date ?? plan.endsOn,
          approvedAt: now,
          approvalHash: digest(input),
          supersedesId: prior?.id ?? null,
        },
      });
      return (await snapshot(db, scope, now)).review;
    },
    { isolationLevel: "Serializable" },
  );
}
