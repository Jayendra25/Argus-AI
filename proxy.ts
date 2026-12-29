import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
];

function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => {
    const value = request.cookies.get(name)?.value;
    return typeof value === "string" && value.length > 0;
  });
}

/**
 * Lightweight optimistic gate for page routes (Next.js 16 Proxy convention).
 * Does not query the database: Server Components and every API Route Handler
 * perform authoritative database-backed session verification via `auth()`.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Never redirect `/login` to `/` based only on cookie presence, or a revoked
  // or expired cookie would loop with the server-side session check on `/`.
  if (pathname === "/login") {
    return NextResponse.next();
  }

  if (!hasSessionCookie(request)) {
    const loginUrl = new URL("/login", request.url);
    const callbackPath = `${pathname}${search}`;
    if (
      callbackPath !== "/" &&
      callbackPath.startsWith("/") &&
      !callbackPath.startsWith("//") &&
      !callbackPath.startsWith("/\\")
    ) {
      loginUrl.searchParams.set("callbackUrl", callbackPath);
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
