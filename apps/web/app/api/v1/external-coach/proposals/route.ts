import { withSensitiveRoute } from "../../_security.ts";
import { externalCoachProposalList, externalCoachProposalRequest } from "../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(externalCoachProposalList, { cloudHandling: "actor-scoped" });
export const POST = withSensitiveRoute(externalCoachProposalRequest, { cloudHandling: "actor-scoped" });
