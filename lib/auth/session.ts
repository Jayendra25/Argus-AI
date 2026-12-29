import { cache } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { auth } from "@/auth";
import { errorResponse, jsonError } from "@/lib/api/http";
import type { UserProfile } from "@/types/chat";

/**
 * Only return relative same-origin paths so OAuth redirects cannot be abused
 * as open redirects or loop back into `/login` or `/api/`.
 */
export function safeCallbackPath(value: unknown): string {
  if (typeof value !== "string") return "/";
  const trimmed = value.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return "/";
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?")) return "/";
  if (trimmed === "/api" || trimmed.startsWith("/api/")) return "/";
  return trimmed;
}

export function getMissingAuthEnvVars(): string[] {
  const missing: string[] = [];
  if (!process.env.GOOGLE_CLIENT_ID?.trim()) missing.push("GOOGLE_CLIENT_ID");
  if (!process.env.GOOGLE_CLIENT_SECRET?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
  if (!process.env.AUTH_SECRET?.trim() && !process.env.NEXTAUTH_SECRET?.trim()) {
    missing.push("AUTH_SECRET");
  }
  return missing;
}

export function isGoogleAuthConfigured(): boolean {
  return getMissingAuthEnvVars().length === 0;
}

function toUserProfile(session: { user?: { id?: string; name?: string | null; email?: string | null; image?: string | null } } | null): UserProfile | null {
  const id = session?.user?.id?.trim();
  if (!id) return null;
  return {
    id,
    name: session?.user?.name ?? null,
    email: session?.user?.email ?? null,
    image: session?.user?.image ?? null,
  };
}

/**
 * Read the current authenticated user from the database-backed Auth.js session.
 * Memoized per React render pass via `cache()`; never cached across requests so
 * sign-out and expiry take effect immediately.
 */
export const getOptionalUser = cache(async (): Promise<UserProfile | null> => {
  // Opt out of build-time and prefetch prerendering: Auth.js reads request
  // headers/cookies and uses crypto APIs while validating database sessions.
  await io();
  const session = await auth();
  return toUserProfile(session);
});

/** Enforce authentication in Server Components, redirecting to `/login` when absent or expired. */
export async function requirePageUser(): Promise<UserProfile> {
  const user = await getOptionalUser();
  if (!user) {
    redirect("/login");
  }
  return user;
}

/** Enforce authentication in API Route Handlers, returning a 401 JSON error when missing or expired. */
export async function requireApiUser(): Promise<
  { ok: true; user: UserProfile } | { ok: false; response: NextResponse }
> {
  try {
    const session = await auth();
    const user = toUserProfile(session);
    if (!user) {
      return {
        ok: false,
        response: jsonError("UNAUTHORIZED", "Please sign in to continue.", 401),
      };
    }
    return { ok: true, user };
  } catch (error) {
    return { ok: false, response: errorResponse(error, "auth.session") };
  }
}
