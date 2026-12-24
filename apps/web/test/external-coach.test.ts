import test from "node:test";
import assert from "node:assert/strict";
import { externalCoachDateRangeSchema, externalCoachDecisionSchema, externalCoachProposalInputSchema } from "../../../packages/core/src/contracts/external-coach.ts";

const request = {
  planId: "plan-a", planVersion: 3, planRevision: 5, sessionId: "intervals",
  idempotencyKey: "external-coach-request-0001",
  edit: { operation: "reschedule", date: "2026-12-25", expectedRevision: 7, reason: "Move Thursday intervals to Friday after a work conflict." },
};

test("external coach proposal accepts one validated immutable session edit", () => {
  assert.equal(externalCoachProposalInputSchema.safeParse(request).success, true);
  for (const patch of [
    { ...request, athleteId: "another-athlete" },
    { ...request, planRevision: 0 },
    { ...request, idempotencyKey: "short" },
    { ...request, edit: { ...request.edit, changes: { entirePlan: {} } } },
    { ...request, edit: { operation: "amend", expectedRevision: 7, reason: "change it", changes: { status: "completed" } } },
  ]) assert.equal(externalCoachProposalInputSchema.safeParse(patch).success, false);
});

test("bounded calendar requests permit at most 31 days and reject reverse ranges", () => {
  assert.equal(externalCoachDateRangeSchema.safeParse({ from: "2026-12-24", to: "2027-01-23" }).success, true);
  assert.equal(externalCoachDateRangeSchema.safeParse({ from: "2026-12-24", to: "2027-01-24" }).success, false);
  assert.equal(externalCoachDateRangeSchema.safeParse({ from: "2026-12-25", to: "2026-12-24" }).success, false);
  assert.equal(externalCoachDateRangeSchema.safeParse({ from: "2026-02-30", to: "2026-03-02" }).success, false);
});

test("the only proposal decisions are explicit approve or reject", () => {
  for (const decision of ["approve", "reject"]) assert.equal(externalCoachDecisionSchema.safeParse({ decision }).success, true);
  for (const decision of ["apply", "edit", "approve-all"]) assert.equal(externalCoachDecisionSchema.safeParse({ decision }).success, false);
});
