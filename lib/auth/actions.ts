"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { safeCallbackPath } from "@/lib/auth/session";

export async function signInWithGoogle(callbackUrl?: string): Promise<void> {
  const redirectTo = safeCallbackPath(callbackUrl);
  try {
    await signIn("google", { redirectTo });
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(`/login?error=${encodeURIComponent(error.type)}`);
    }
    // Rethrow Next.js redirect errors so the OAuth redirect proceeds normally.
    throw error;
  }
}

export async function signOutUser(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
