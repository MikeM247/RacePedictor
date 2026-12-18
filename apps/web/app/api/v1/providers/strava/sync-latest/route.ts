import { withSensitiveRoute } from "../../../_security.ts";
import { requireStravaAthleteScope } from "../_shared.ts";
import { ApiHttpError, success } from "../../../../../../lib/server/api-response.ts";
import { getStravaConnectionComposition } from "../../../../../../lib/server/strava/composition.ts";
import { getStravaIngestionComposition } from "../../../../../../lib/server/strava/ingestion-composition.ts";
import { PrismaStravaIngestionJobRepository } from "../../../../../../../../packages/db/src/cloud/index.js";
import { evaluateOperationalGuardrails } from "../../../../../../../../packages/core/src/services/operational-guardrails.ts";

export const dynamic = "force-dynamic";
async function handle(security: Parameters<typeof requireStravaAthleteScope>[0], request: Request) {
  const scope = requireStravaAthleteScope(security);
  const connection = getStravaConnectionComposition();
  if ((await connection.service.status(scope)).displayStatus !== "connected") throw new ApiHttpError(409, "CONFLICT", "Connect Strava in Settings first.");
  const ingestion = getStravaIngestionComposition();
  if (request.method === "POST") {
    const origin = request.headers.get("origin");
    if (origin) {
      let parsed: URL;
      try { parsed = new URL(origin); } catch { throw new ApiHttpError(403, "FORBIDDEN", "Request origin is invalid"); }
      if (parsed.host !== request.headers.get("host") || !["https:", "http:"].includes(parsed.protocol)) throw new ApiHttpError(403, "FORBIDDEN", "Request origin is invalid");
    }
    const input = await request.json().catch(() => null);
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) throw new ApiHttpError(400, "VALIDATION_ERROR", "An empty request is required");
    if (!evaluateOperationalGuardrails(await ingestion.usage.readUsage()).processingAllowed) throw new ApiHttpError(503, "UNAVAILABLE", "Sync is paused. Check operations in Settings.");
  }
  const jobs = new PrismaStravaIngestionJobRepository({ prisma: connection.prisma });
  const job = await jobs.manualLatest(scope, request.method === "POST");
  if (request.method === "POST" && job?.status === "queued" && Date.parse(job.availableAt) <= Date.now()) ingestion.schedule(job.jobId);
  return success({ job }, request.method === "POST" ? 202 : 200);
}
export const GET = withSensitiveRoute(handle, { cloudHandling: "actor-scoped" });
export const POST = withSensitiveRoute(handle, { cloudHandling: "actor-scoped" });
