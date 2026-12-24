import { withSensitiveRoute } from "../../_security.ts";
import { externalCoachConnection } from "../../../../../lib/server/external-coach.ts";
export const dynamic = "force-dynamic";
export const GET = withSensitiveRoute(externalCoachConnection, { cloudHandling: "actor-scoped" });
