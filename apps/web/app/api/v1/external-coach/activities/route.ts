import { withSensitiveRoute } from "../../_security.ts";
import { externalCoachActivities } from "../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(externalCoachActivities, { cloudHandling: "actor-scoped" });
