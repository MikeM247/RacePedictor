import { handleMemory, withCoachRoute } from "../../../../../lib/server/coach-chat-handlers.ts";
export const dynamic = "force-dynamic";
export const GET = withCoachRoute(handleMemory);
export const POST = withCoachRoute(handleMemory);
