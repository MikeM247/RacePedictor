import { withSensitiveRoute } from "../../../_security.ts";
import { externalCoachProposalRead } from "../../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(async (security, request, context: { params: Promise<{ proposalId: string }> }) =>
  externalCoachProposalRead(security, request, (await context.params).proposalId), { cloudHandling: "actor-scoped" });
