import { z } from "zod";

const activityId = z.string().min(1).max(128);
export const runDecision = z.union([
  z.object({ activityId, action: z.literal("dismiss") }).strict(),
  z.object({
    activityId, action: z.literal("save"),
    overallRpe: z.number().int().min(1).max(10).optional(),
    contextNotes: z.string().trim().min(1).max(500).optional(),
  }).strict().refine(input => input.overallRpe !== undefined || input.contextNotes !== undefined),
]);

export const runInbox = z.object({
  remaining: z.number().int().nonnegative(),
  run: z.object({
    id: activityId, title: z.string().nullable(), occurredAt: z.string().datetime(),
    localOccurredAt: z.string().nullable(), distanceM: z.number(),
    elapsedTimeS: z.number(), avgPaceSecPerKm: z.number(),
  }).nullable(),
});
export type RunInbox = z.infer<typeof runInbox>;
export type RunDecision = z.infer<typeof runDecision>;
