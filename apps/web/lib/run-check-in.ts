import { z } from "zod";

const activityId = z.string().min(1).max(128);
const match = z.object({
  planId: z.string().min(1).max(256), sessionId: z.string().min(1).max(256),
  revision: z.number().int().positive(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
const choice = match.extend({
  title: z.string(), durationMinutes: z.number(), distanceMeters: z.number().optional(),
  startTime: z.string().optional(), intensityRpe: z.number().optional(),
});
export type WorkoutMatch = z.infer<typeof match>;

export const runDecision = z.union([
  z.object({ activityId, action: z.literal("link"), match }).strict(),
  z.object({ activityId, action: z.literal("unlink"), matchId: z.string().min(1).max(128) }).strict(),
  z.object({ activityId, action: z.literal("dismiss") }).strict(),
  z.object({
    activityId, action: z.literal("save"), match: match.optional(),
    overallRpe: z.number().int().min(1).max(10).optional(),
    contextNotes: z.string().trim().min(1).max(500).optional(),
  }).strict().refine(input => input.match !== undefined || input.overallRpe !== undefined || input.contextNotes !== undefined),
]);

export const runInbox = z.object({
  remaining: z.number().int().nonnegative(),
  run: z.object({
    candidates: z.array(choice).default([]),
    id: activityId, title: z.string().nullable(), occurredAt: z.string().datetime(),
    localOccurredAt: z.string().nullable(), distanceM: z.number(),
    elapsedTimeS: z.number(), avgPaceSecPerKm: z.number(),
  }).nullable(),
});
export type RunInbox = z.infer<typeof runInbox>;
export type RunDecision = z.infer<typeof runDecision>;
