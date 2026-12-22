import { withSensitiveRoute } from "../_security.ts";
import { runCheckInRequest } from "../../../../lib/server/run-check-in.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const GET = withSensitiveRoute(runCheckInRequest, { cloudHandling: "actor-scoped" });
export const PUT = withSensitiveRoute(runCheckInRequest, { cloudHandling: "actor-scoped" });
