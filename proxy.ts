// Optimistic check only (ADR-052): without a session cookie, send the visitor to /login.
// The real check happens in lib/data/portal.ts and in every Server Action.
import { type NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE = "portal_session";

export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  // Everything except the login page, Next.js assets and the favicon.
  matcher: ["/((?!login|_next/static|_next/image|favicon.ico).*)"],
};
