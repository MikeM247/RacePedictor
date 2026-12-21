import { z } from "zod";
const id = z.string().min(1).max(128);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const note = z
  .string()
  .trim()
  .min(3)
  .max(300)
  .refine((v) => !/[\r\n]|https?:\/\/|\bBearer\s|\d{1,3}\.\d{4,}\s*[, ]\s*-?\d{1,3}\.\d{4,}/i.test(v));
const fields = {
  guidance: note,
  reason: note,
  kind: z.enum(["session", "plan"]),
  supersedesId: id.nullable(),
};
export const approvalSchema = z
  .object({ ...fields, approve: z.literal(true), basis: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export type Approval = z.infer<typeof approvalSchema>;
const num = z.number();
const decision = z
  .object({
    ...fields,
    id,
    planId: id,
    planVersion: num,
    activityId: id,
    activityRevision: num,
    reflectionRevision: num,
    sessionId: id.nullable(),
    sessionRevision: num.nullable(),
    approvedAt: z.string().datetime(),
    throughDate: date,
  })
  .strict();
export const coachingBriefSchema = z
  .object({
    localDate: date,
    timezone: z.string(),
    plan: z.object({ id, version: num, startsOn: date, endsOn: date, publishedAt: z.string() }).nullable(),
    upcoming: z.array(
      z.object({
        id,
        date,
        kind: z.string(),
        minutes: num,
        intensityRpe: num.nullable(),
        revision: num,
        easy: z.boolean(),
      }),
    ),
    recent: z.array(
      z.object({
        id,
        date,
        sport: z.string(),
        metres: num,
        seconds: num,
        revision: num,
        reflectionRevision: num.nullable(),
        rpe: num.nullable(),
        expectation: z.enum(["as_expected", "harder", "easier", "unsure"]).nullable(),
      }),
    ),
    freshness: z.object({ lastSync: z.string().nullable(), status: z.enum(["recent", "stale", "unknown"]) }),
    decisions: z.array(decision),
  })
  .strict();
export type CoachingBrief = z.infer<typeof coachingBriefSchema>;
export type Review = {
  brief: CoachingBrief;
  generatedAt: string;
  basis: string;
  target: string | null;
  suggestion: string | null;
};
export function datedBrief({ brief: b, generatedAt }: Review) {
  return [
    "ORBIT • " + generatedAt + " • " + b.timezone,
    b.plan ? "Plan " + b.plan.id + " v" + b.plan.version + " through " + b.plan.endsOn : "No current plan",
    "Activity sync " + b.freshness.status + " • " + (b.freshness.lastSync ?? "unconfirmed"),
    ...b.upcoming.map(
      (s) => s.date + " • " + s.id + " • " + (s.easy ? "easy " : "") + s.kind + " • " + s.minutes + " min",
    ),
    ...b.recent.map(
      (a) =>
        a.date +
        " • " +
        a.id +
        " r" +
        a.revision +
        " • " +
        a.metres +
        " m • " +
        (a.rpe == null ? "effort unavailable" : a.rpe + "/10") +
        " • " +
        (a.expectation?.replaceAll("_", " ") ?? "expectation unknown") +
        " • reflection " +
        (a.reflectionRevision ?? "unavailable"),
    ),
    ...b.decisions.map(
      (d) =>
        "Approved " +
        d.approvedAt +
        " • " +
        (d.sessionId ?? "plan") +
        " through " +
        d.throughDate +
        " • " +
        d.guidance +
        " Reason — " +
        d.reason +
        " Evidence — " +
        d.activityId +
        " r" +
        d.activityRevision +
        ", reflection " +
        d.reflectionRevision,
    ),
    ...(!b.decisions.length ? ["No applicable approved coaching decisions."] : []),
    "Check for newer runs or plan changes before using this snapshot.",
  ].join("\n");
}
