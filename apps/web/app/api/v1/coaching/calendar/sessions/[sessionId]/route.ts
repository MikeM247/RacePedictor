import { withSensitiveRoute } from "../../../../_security.ts";
import { withCoachingService } from "../../../_shared.ts";
import { handleCloudCalendarSessionLocation } from "../../../../../../../lib/server/cloud-read-handlers.ts";
import { ApiHttpError } from "../../../../../../../lib/server/api-response.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type RouteContext = { params: Promise<{ sessionId: string }> };

export const GET = withSensitiveRoute(async (security, request, context: RouteContext) => {
  const { sessionId } = await context.params;
  const planId = new URL(request.url).searchParams.get("planId") ?? undefined;
  if (security.mode === "authenticated") return handleCloudCalendarSessionLocation(security, sessionId, undefined, planId);
  return withCoachingService((service) => {
    if (planId && service.getActivePlan()?.id !== planId) throw new ApiHttpError(404, "NOT_FOUND", "Planned session not found");
    const session = service.listActiveCalendar().find(candidate => candidate.id === sessionId);
    if (!session) throw new ApiHttpError(404, "NOT_FOUND", "Planned session not found");
    return { id: session.id, date: session.effectiveDate };
  });
}, { cloudHandling: "actor-scoped" });
