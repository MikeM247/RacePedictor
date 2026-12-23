import { withSensitiveRoute } from "../../../../_security.ts";
import { externalCoachProposalDecision } from "../../../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const POST = withSensitiveRoute(async (security, request, context: { params: Promise<{ proposalId: string }> }) =>
  externalCoachProposalDecision(security, request, (await context.params).proposalId), { cloudHandling: "actor-scoped" });
