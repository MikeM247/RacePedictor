import { createHash } from "node:crypto";
import { athleteScopeFor, type AthleteScope } from "../../../../packages/core/src/contracts/auth.ts";
import { externalCoachDateRangeSchema, externalCoachDecisionSchema, externalCoachProposalInputSchema } from "../../../../packages/core/src/contracts/external-coach.ts";
import { PrismaCloudCoachingRepository, PrismaCalendarSessionAmendmentRepository, readEffectiveSessions, previewCalendarSessionAmendment, CalendarSessionAmendmentError } from "../../../../packages/db/src/cloud/index.js";
import { getCloudPrismaClient } from "../../../../packages/db/src/cloud/prisma-client.js";
import { resolveCoachContext } from "./coach-context.ts";
import { getCloudReadComposition } from "./cloud-read-composition.ts";
import { ApiHttpError, success } from "./api-response.ts";
import type { SensitiveRouteContext } from "./route-security.ts";

const denied = () => new ApiHttpError(403, "FORBIDDEN", "An owner browser session is required.");
const conflict = () => new ApiHttpError(409, "CONFLICT", "The plan changed. Refresh context and propose the change again.");
const invalid = () => new ApiHttpError(400, "VALIDATION_ERROR", "The coaching request is invalid.");
function ownerScope(security: SensitiveRouteContext): AthleteScope {
  if (security.mode !== "authenticated" || security.actor.credentialKind !== "session" ||
      !security.actor.permittedAthleteIds.includes(security.actor.activeAthleteId)) throw denied();
  return athleteScopeFor(security.actor);
}
async function assertOwner(db: any, scope: AthleteScope) {
  const access = await db.athleteAccess.findUnique({ where: { userId_athleteId: { userId: scope.actor.userId, athleteId: scope.athleteId } }, select: { role: true } });
  if (access?.role !== "owner") throw denied();
}
function response(data: unknown) {
  const result = success(data);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}
function readMethod(request: Request) {
  if (request.method !== "GET") throw new ApiHttpError(405, "VALIDATION_ERROR", "Use a supported read method.");
}
async function jsonBody(request: Request) {
  if (request.headers.get("origin") !== new URL(process.env.AUTH_URL || request.url).origin ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      Number(request.headers.get("content-length")) > 8192) throw denied();
  const raw = await request.text().catch(() => { throw invalid(); });
  if (new TextEncoder().encode(raw).byteLength > 8192) throw invalid();
  try { return JSON.parse(raw); } catch { throw invalid(); }
}
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
const digest = (value: unknown) => createHash("sha256").update(stableJson(value)).digest("hex");
function editForService(edit: any, idempotencyKey: string) {
  return { operation: edit.operation, reason: edit.reason, expectedRevision: edit.expectedRevision, idempotencyKey,
    changes: edit.operation === "reschedule" ? { effectiveDate: edit.date } : edit.operation === "amend" ? edit.changes : {} };
}

export async function externalCoachConnection(security: SensitiveRouteContext, request: Request) {
  readMethod(request);
  const scope = ownerScope(security);
  await assertOwner(getCloudPrismaClient(), scope);
  return response({ identity: "verified-owner-session", athleteId: scope.athleteId, capabilities: ["read:context", "read:calendar", "read:activity", "propose:session", "review:proposal"], externalClient: "unverified" });
}
export async function externalCoachContext(security: SensitiveRouteContext, request: Request) {
  readMethod(request);
  const scope = ownerScope(security);
  await assertOwner(getCloudPrismaClient(), scope);
  const composition = getCloudReadComposition();
  const context = await resolveCoachContext(composition, scope);
  const plan = await composition.coaching.getActivePlan(scope).catch(() => null);
  return response({ generatedAt: new Date().toISOString(), freshness: context.coachingBrief?.freshness ?? { status: "unknown", lastSync: null },
    plan: plan ? { id: plan.id, version: plan.version, revision: plan.revision, startsOn: plan.startsOn, endsOn: plan.endsOn } : null,
    context, approvedMemory: context.coachingBrief?.decisions ?? [], sources: context.sources });
}
export async function externalCoachCalendar(security: SensitiveRouteContext, request: Request) {
  readMethod(request);
  const scope = ownerScope(security);
  const url = new URL(request.url);
  const range = externalCoachDateRangeSchema.safeParse({ from: url.searchParams.get("from"), to: url.searchParams.get("to") });
  if (!range.success) throw invalid();
  const composition = getCloudReadComposition();
  await assertOwner(getCloudPrismaClient(), scope);
  const plan = await composition.coaching.getActivePlan(scope);
  if (!plan) return response({ plan: null, sessions: [], status: "no-plan" });
  if (range.data.from < plan.startsOn || range.data.to > plan.endsOn) throw invalid();
  const sessions = await composition.calendarSessions.listActiveCalendar(scope, range.data);
  return response({ plan: { id: plan.id, version: plan.version, revision: plan.revision }, range: range.data, sessions, status: "available" });
}
export async function externalCoachActivities(security: SensitiveRouteContext, request: Request) {
  readMethod(request);
  const scope = ownerScope(security);
  await assertOwner(getCloudPrismaClient(), scope);
  const rawLimit = new URL(request.url).searchParams.get("limit");
  const limit = rawLimit === null ? 10 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw invalid();
  const context = await resolveCoachContext(getCloudReadComposition(), scope);
  return response({ generatedAt: new Date().toISOString(), activities: context.recentActivities.slice(0, limit), sourceAvailability: context.sources.activity, freshness: context.coachingBrief?.freshness ?? { status: "unknown", lastSync: null } });
}
export async function externalCoachActivity(security: SensitiveRouteContext, request: Request, activityId: string) {
  readMethod(request);
  const scope = ownerScope(security);
  await assertOwner(getCloudPrismaClient(), scope);
  const id = decodeURIComponent(activityId).trim();
  if (!id || id.length > 128) throw invalid();
  try {
    const context = await resolveCoachContext(getCloudReadComposition(), scope, { topic: "reflect", selectedRecord: { type: "activity", id } });
    if (context.latestActivity?.id !== id) throw new Error("Activity unavailable");
    return response({ activity: context.latestActivity, plan: context.plan, sources: context.sources, generatedAt: new Date().toISOString() });
  } catch (error: any) {
    if (error?.name === "CoachContextRecordNotFoundError") throw new ApiHttpError(404, "NOT_FOUND", "Activity was not found.");
    throw error;
  }
}
export async function externalCoachProposalRequest(security: SensitiveRouteContext, request: Request) {
  const scope = ownerScope(security);
  const parsed = externalCoachProposalInputSchema.safeParse(await jsonBody(request));
  if (!parsed.success) throw invalid();
  const input = parsed.data;
  const requestHash = digest(input);
  const db = getCloudPrismaClient();
let id: string;
try {
  id = await db.$transaction(async (tx: any) => {
    await assertOwner(tx, scope);
    const prior = await tx.externalCoachProposal.findUnique({ where: { userId_athleteId_idempotencyKey: { userId: scope.actor.userId, athleteId: scope.athleteId, idempotencyKey: input.idempotencyKey } } });
    if (prior) {
      if (prior.requestHash !== requestHash) throw new ApiHttpError(409, "CONFLICT", "This request key already describes a different proposal.");
      return prior.id;
    }
    const plan = await new PrismaCloudCoachingRepository({ prisma: tx }).getActivePlan(scope);
    if (!plan || plan.id !== input.planId || plan.version !== input.planVersion || plan.revision !== input.planRevision) throw conflict();
    const sessions = await readEffectiveSessions(tx, scope, plan, { from: plan.startsOn, to: plan.endsOn });
    const current = sessions.find((session: any) => session.id === input.sessionId);
    const isRestore = input.edit.operation === "restore" && current?.status === "skipped";
    if (!current || current.revision !== input.edit.expectedRevision || (current.status !== "upcoming" && !isRestore) || current.completion) throw conflict();
    const requestForService = editForService(input.edit, "preview-only");
    const next = previewCalendarSessionAmendment(plan, current, current.status, requestForService, new Date());
    const targetDate = next.session.scheduledDate;
    const afterSession = {
      ...next.session,
      prescribedDate: current.prescribedDate,
      effectiveDate: next.session.scheduledDate,
      originalDate: current.originalDate,
      revision: current.revision + 1,
      warnings: current.warnings,
      amendments: current.amendments,
    };
    if (next.status === "upcoming" && next.session.kind !== "rest") {
      const collisions = sessions.filter((session: any) => session.id !== current.id && session.kind !== "rest" && session.status !== "skipped" && session.effectiveDate === targetDate);
      for (const other of collisions) {
        const start = next.session.startTime;
        const otherStart = other.startTime;
        const duration = next.session.durationMinutes;
        const otherDuration = other.durationMinutes;
        if (!start || !otherStart || !duration || !otherDuration) throw new ApiHttpError(409, "CONFLICT", "Another workout is scheduled for that date and its time cannot be safely compared.");
        const minutes = (value: string) => {
          const match = /^(\d{2}):(\d{2})$/.exec(value);
          return match && Number(match[1]) < 24 && Number(match[2]) < 60 ? Number(match[1]) * 60 + Number(match[2]) : null;
        };
        const proposedStart = minutes(start);
        const existingStart = minutes(otherStart);
        if (proposedStart === null || existingStart === null || (proposedStart < existingStart + otherDuration && existingStart < proposedStart + duration)) {
          throw new ApiHttpError(409, "CONFLICT", "This change overlaps another planned session.");
        }
      }
    }
    const warnings = input.edit.operation === "reschedule" ? sessions.filter((session: any) => session.id !== current.id && session.kind === "run" && Math.abs(Date.parse(session.effectiveDate + "T00:00:00Z") - Date.parse(targetDate + "T00:00:00Z")) <= 86400000 && (session.intensityRpe ?? 0) >= 7 && (next.session.intensityRpe ?? 0) >= 7).map((session: any) => "The moved session will be adjacent to the hard session “" + session.title + "”.") : [];
    const activeCount = await tx.externalCoachProposal.count({ where: { userId: scope.actor.userId, athleteId: scope.athleteId, status: "pending", expiresAt: { gt: new Date() } } });
    if (activeCount >= 20) throw new ApiHttpError(409, "CONFLICT", "Review or discard a pending proposal before creating another.");
    const created = await tx.externalCoachProposal.create({ data: {
      userId: scope.actor.userId, athleteId: scope.athleteId, planId: plan.id, sessionId: current.id,
      idempotencyKey: input.idempotencyKey, requestHash, planVersion: plan.version, planRevision: plan.revision, expectedRevision: current.revision,
      operation: input.edit.operation, reason: input.edit.reason, changes: requestForService.changes,
      beforeValues: { session: current, status: current.status }, afterValues: { session: afterSession, status: next.status },
      warnings, status: "pending", expiresAt: new Date(Date.now() + 30 * 60_000),
    } });
    return created.id;
  }, { isolationLevel: "Serializable" });
} catch (error: any) {
  if (error?.code !== "P2002" && error?.code !== "P2034") throw error;
  const prior = await db.externalCoachProposal.findUnique({ where: { userId_athleteId_idempotencyKey: { userId: scope.actor.userId, athleteId: scope.athleteId, idempotencyKey: input.idempotencyKey } } });
  if (!prior || prior.requestHash !== requestHash) throw conflict();
  id = prior.id;
}
  return response(await readExternalProposal(scope, id));
}
async function readExternalProposal(scope: AthleteScope, id: string) {
  const db = getCloudPrismaClient();
  await assertOwner(db, scope);
  const proposal = await db.externalCoachProposal.findFirst({ where: { id, userId: scope.actor.userId, athleteId: scope.athleteId } });
  if (!proposal) throw new ApiHttpError(404, "NOT_FOUND", "Proposal was not found.");
  if (proposal.status === "pending" && proposal.expiresAt <= new Date()) {
    await db.externalCoachProposal.updateMany({ where: { id, userId: scope.actor.userId, athleteId: scope.athleteId, status: "pending" }, data: { status: "expired" } });
    return { ...proposal, status: "expired" };
  }
  return proposal;
}
export async function externalCoachProposalRead(security: SensitiveRouteContext, request: Request, id: string) {
  readMethod(request);
  return response(await readExternalProposal(ownerScope(security), decodeURIComponent(id)));
}
export async function externalCoachProposalList(security: SensitiveRouteContext, request: Request) {
  readMethod(request);
  const scope = ownerScope(security);
  const db = getCloudPrismaClient();
  await assertOwner(db, scope);
  await db.externalCoachProposal.updateMany({ where: { userId: scope.actor.userId, athleteId: scope.athleteId, status: "pending", expiresAt: { lte: new Date() } }, data: { status: "expired" } });
  return response({ proposals: await db.externalCoachProposal.findMany({ where: { userId: scope.actor.userId, athleteId: scope.athleteId }, orderBy: [{ createdAt: "desc" }], take: 50 }) });
}
export async function externalCoachProposalDecision(security: SensitiveRouteContext, request: Request, id: string) {
  const scope = ownerScope(security);
  const parsed = externalCoachDecisionSchema.safeParse(await jsonBody(request));
  if (!parsed.success) throw invalid();
  const db = getCloudPrismaClient();
  const result: { error?: string; proposal?: any; session?: any; reused?: boolean } = await db.$transaction(async (tx: any) => {
    await assertOwner(tx, scope);
    const proposal = await tx.externalCoachProposal.findFirst({ where: { id: decodeURIComponent(id), userId: scope.actor.userId, athleteId: scope.athleteId } });
    if (!proposal) throw new ApiHttpError(404, "NOT_FOUND", "Proposal was not found.");
    if (proposal.status === "approved") {
      if (parsed.data.decision !== "approve") throw conflict();
      return { proposal, session: (proposal.afterValues as any)?.session ?? null, reused: true };
    }
    if (proposal.status === "rejected") {
      if (parsed.data.decision !== "reject") throw conflict();
      return { proposal, reused: true };
    }
    if (proposal.status !== "pending" || proposal.expiresAt <= new Date()) {
      if (proposal.status === "pending") {
        await tx.externalCoachProposal.update({ where: { id: proposal.id }, data: { status: "expired" } });
        return { error: "expired" };
      }
      return { error: proposal.status };
    }
    if (parsed.data.decision === "reject") {
      const rejected = await tx.externalCoachProposal.update({ where: { id: proposal.id }, data: { status: "rejected", reviewedAt: new Date(), reviewedByUserId: scope.actor.userId } });
      return { proposal: rejected, reused: false };
    }
    const plan = await new PrismaCloudCoachingRepository({ prisma: tx }).getActivePlan(scope);
    if (!plan || plan.id !== proposal.planId || plan.version !== proposal.planVersion || plan.revision !== proposal.planRevision) {
      await tx.externalCoachProposal.update({ where: { id: proposal.id }, data: { status: "stale", reviewedAt: new Date(), reviewedByUserId: scope.actor.userId } });
      return { error: "stale" };
    }
    const completion = await tx.runSessionMatch.findFirst({
      where: { athleteId: scope.athleteId, planId: proposal.planId, sessionId: proposal.sessionId,
        activity: { deletedAt: null, sport: { in: ["run", "trail_run", "treadmill_run"] } } },
      select: { id: true },
    });
    if (completion) {
      await tx.externalCoachProposal.update({ where: { id: proposal.id }, data: { status: "stale", reviewedAt: new Date(), reviewedByUserId: scope.actor.userId } });
      return { error: "stale" };
    }
    const service = new PrismaCalendarSessionAmendmentRepository({ prisma: getCloudPrismaClient() });
    const applied = await service.amendInTransaction(tx, scope, proposal.sessionId, {
      operation: proposal.operation, reason: proposal.reason, expectedRevision: proposal.expectedRevision,
      idempotencyKey: "external-coach:" + proposal.id, changes: proposal.changes, actorKind: "external-coach",
    });
    const approved = await tx.externalCoachProposal.updateMany({
      where: { id: proposal.id, userId: scope.actor.userId, athleteId: scope.athleteId, status: "pending", expectedRevision: proposal.expectedRevision, planVersion: proposal.planVersion, planRevision: proposal.planRevision },
      data: { status: "approved", reviewedAt: new Date(), reviewedByUserId: scope.actor.userId, amendmentRevision: applied.amendment.resultingRevision },
    });
    if (approved.count !== 1) throw conflict();
    return { proposal: await tx.externalCoachProposal.findUnique({ where: { id: proposal.id } }), session: applied.session, reused: false };
  }, { isolationLevel: "Serializable" }).catch(async (error: any) => {
    if (error?.code === "P2034" || error?.code === "P2002") {
      const latest = await db.externalCoachProposal.findFirst({ where: { id: decodeURIComponent(id), userId: scope.actor.userId, athleteId: scope.athleteId } });
      if (latest?.status === "approved" && parsed.data.decision === "approve") return { proposal: latest, session: (latest.afterValues as any)?.session ?? null, reused: true };
      if (latest?.status === "rejected" && parsed.data.decision === "reject") return { proposal: latest, reused: true };
    }
    if (error?.code === "P2034" || error?.code === "P2002" || (error instanceof CalendarSessionAmendmentError && ["REVISION_CONFLICT", "SESSION_NOT_FOUND", "FUTURE_ONLY", "INVALID_STATE", "IDEMPOTENCY_CONFLICT"].includes(error.code))) {
      await db.externalCoachProposal.updateMany({ where: { id: decodeURIComponent(id), userId: scope.actor.userId, athleteId: scope.athleteId, status: "pending" }, data: { status: "stale", reviewedAt: new Date(), reviewedByUserId: scope.actor.userId } }).catch(() => undefined);
      throw conflict();
    }
    throw error;
  });
  if (result.error) throw new ApiHttpError(409, "CONFLICT", "This proposal is " + result.error + ". Refresh context and create another.");
  return response(result);
}
