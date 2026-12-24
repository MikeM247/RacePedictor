import { z } from "zod";
import { calendarEditHttpRequestSchema } from "./coaching.ts";

export const externalCoachProposalInputSchema = z.object({
  planId: z.string().min(1).max(128),
  planVersion: z.number().int().positive(),
  planRevision: z.number().int().positive(),
  sessionId: z.string().min(1).max(128),
  idempotencyKey: z.string().min(16).max(128).regex(/^[a-zA-Z0-9._:-]+$/),
  edit: calendarEditHttpRequestSchema,
}).strict().refine(input => input.edit.operation !== "skip" || input.edit.reason.length >= 3, {
  path: ["edit", "reason"], message: "Explain why the workout should be skipped",
});

export const externalCoachDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
}).strict();

export const externalCoachDateRangeSchema = z.object({
  from: z.string().refine(isRealDate, "Expected a real YYYY-MM-DD date"),
  to: z.string().refine(isRealDate, "Expected a real YYYY-MM-DD date"),
}).strict().refine(({ from, to }) => to >= from && Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z") <= 30 * 86400000, {
  message: "Choose a date range of at most 31 days",
});

function isRealDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
