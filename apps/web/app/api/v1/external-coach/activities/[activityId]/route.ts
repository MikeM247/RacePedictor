import { withSensitiveRoute } from "../../../_security.ts";
import { externalCoachActivity } from "../../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(async (security, request, context: { params: Promise<{ activityId: string }> }) =>
  externalCoachActivity(security, request, (await context.params).activityId), { cloudHandling: "actor-scoped" });
