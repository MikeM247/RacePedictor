import { withSensitiveRoute } from "../../../_security.ts";
import { registrationRequest } from "../../../../../../lib/server/race-registration.ts";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const GET = withSensitiveRoute(registrationRequest, { cloudHandling: "actor-scoped" });
export const PUT = withSensitiveRoute(registrationRequest, { cloudHandling: "actor-scoped" });
