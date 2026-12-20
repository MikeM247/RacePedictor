import { NextResponse, type NextRequest } from "next/server.js";
import { sensitiveBoundaryDenial } from "./lib/server/route-security.ts";

export async function proxy(request: NextRequest) {
  const configuredAuthUrl = process.env.AUTH_URL?.trim();
  const signInUrl = new URL("/login", configuredAuthUrl || request.url);
  if (request.nextUrl.pathname === "/login") {
    // Next may normalize nextUrl to its internal server origin in development.
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
    const protocol = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
    if (configuredAuthUrl && `${protocol}://${host}` !== signInUrl.origin) {
      // Host-only PKCE cookies must be created where the OAuth callback returns.
      // A POST from an old alias starts over with a GET instead of replaying it.
      return NextResponse.redirect(signInUrl, 303);
    }
    return NextResponse.next();
  }
  // The layout uses this only to partition tab memory, never to authorize reads.
  let scope = "";
  const denial = await sensitiveBoundaryDenial(request, undefined, (context) => {
    if (context.mode === "authenticated") {
      scope = JSON.stringify([context.actor.userId, context.actor.activeAthleteId]);
    }
  });
  if (denial?.status === 401 && request.nextUrl.pathname.startsWith("/dashboard")) {
    return NextResponse.redirect(signInUrl);
  }
  if (denial) return denial;
  if (!request.nextUrl.pathname.startsWith("/dashboard")) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set("x-dashboard-scope", encodeURIComponent(scope));
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/login", "/dashboard/:path*", "/api/v1/:path*"],
};
