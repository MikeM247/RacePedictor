import { getCloudPrismaClient } from "../../../../packages/db/src/cloud/prisma-client.js";
import { PrismaCloudCoachingRepository } from "../../../../packages/db/src/cloud/index.js";
import type { AthleteScope } from "../../../../packages/core/src/contracts/auth.ts";
import type { TrainingPlan, WeekEdit } from "../../../../packages/core/src/contracts/coaching.ts";
import { ApiHttpError } from "./api-response.ts";

export async function readWeekPurposes(scope: AthleteScope, plan: TrainingPlan, db = getCloudPrismaClient()) {
  const { athleteId, actor } = scope;
  const [owner, rows] = await Promise.all([
    db.athleteAccess.findFirst({ where: { athleteId, userId: actor.userId, role: "owner" }, select: { id: true } }),
    db.weekPurpose.findMany({
      where: { athleteId, planId: plan.id, planVersion: plan.version },
      orderBy: { revision: "desc" }, distinct: ["monday"],
      select: { monday: true, purpose: true, revision: true },
    }),
  ]);
  return plan.weeklyStructure.map(({ weekStartsOn: monday, focus }) => {
    const row = rows.find(item => item.monday === monday);
    return { monday, focus, purpose: row?.purpose ?? null, revision: row?.revision ?? 0, editable: !!owner && actor.credentialKind === "session" };
  });
}

const conflict = () => new ApiHttpError(409, "CONFLICT", "Plan or purpose changed. Reload Calendar before editing.");

export async function saveWeekPurpose(scope: AthleteScope, edit: WeekEdit, db = getCloudPrismaClient()) {
  const { actor, athleteId } = scope;
  const { planId, planVersion, monday, revision, purpose } = edit;
  try {
    return await db.$transaction(async tx => {
      if (actor.credentialKind !== "session" || actor.activeAthleteId !== athleteId || !actor.permittedAthleteIds.includes(athleteId) ||
          !await tx.athleteAccess.findFirst({ where: { athleteId, userId: actor.userId, role: "owner" }, select: { id: true } }))
        throw new ApiHttpError(403, "FORBIDDEN", "Owner access required.");
      const plan = await new PrismaCloudCoachingRepository({ prisma: tx }).getActivePlan(scope);
      if (!plan || plan.id !== planId || plan.version !== planVersion ||
          !plan.weeklyStructure.some(week => week.weekStartsOn === monday)) throw conflict();
      const where = { athleteId, planId, planVersion, monday };
      const latest = await tx.weekPurpose.findFirst({ where, orderBy: { revision: "desc" } });
      if ((latest?.revision ?? 0) !== revision) throw conflict();
      return tx.weekPurpose.create({
        data: { ...where, userId: actor.userId, purpose, revision: revision + 1 },
        select: { monday: true, revision: true, purpose: true },
      });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (["P2002", "P2034"].includes((error as { code?: string }).code ?? "")) throw conflict();
    throw error;
  }
}
