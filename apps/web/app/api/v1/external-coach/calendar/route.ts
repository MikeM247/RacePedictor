import { withSensitiveRoute } from "../../_security.ts";
import { externalCoachCalendar } from "../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(externalCoachCalendar, { cloudHandling: "actor-scoped" });
