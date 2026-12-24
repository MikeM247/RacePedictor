import { withSensitiveRoute } from "../../_security.ts";
import { externalCoachContext } from "../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(externalCoachContext, { cloudHandling: "actor-scoped" });
