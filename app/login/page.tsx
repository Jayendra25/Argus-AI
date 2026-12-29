import { Suspense } from "react";
import type { Metadata } from "next";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { BrandMark } from "@/components/chat/brand-mark";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getMissingAuthEnvVars,
  getOptionalUser,
  safeCallbackPath,
} from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to Argus with Google to access your private research history.",
};

const ERROR_MESSAGES: Record<string, string> = {
  AccessDenied: "Access was denied. Please try again with an authorized Google account.",
  Configuration:
    "Couldn't complete sign-in due to a server configuration or database issue. Check your environment variables, database migrations, and server logs, then try again.",
  OAuthAccountNotLinked:
    "This email is already associated with another sign-in method.",
  OAuthCallbackError: "Google sign-in didn't complete. Please try again.",
  OAuthSignin: "Couldn't start Google sign-in. Please try again.",
  SessionRequired: "Please sign in to continue.",
  Verification: "The sign-in link is no longer valid. Please try again.",
};

function resolveErrorMessage(raw: string | string[] | undefined): string | null {
  const code = Array.isArray(raw) ? raw[0] : raw;
  if (!code) return null;
  return ERROR_MESSAGES[code] ?? "Couldn't sign you in right now. Please try again.";
}

type SearchParamsPromise = Promise<{
  callbackUrl?: string | string[];
  error?: string | string[];
}>;

export default function LoginPage({
  searchParams,
}: {
  searchParams: SearchParamsPromise;
}) {
  return (
    <main className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-background px-4 py-12 text-foreground">
      {/* Ambient glow matching the Argus brand mark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_50%_0%,oklch(0.84_0.135_163/10%),transparent_70%)]"
      />

      <div className="relative w-full max-w-[400px]">
        <Suspense fallback={<LoginCardSkeleton />}>
          <LoginCard searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function LoginCard({
  searchParams,
}: {
  searchParams: SearchParamsPromise;
}) {
  await io();
  const params = await searchParams;
  const rawCallback = Array.isArray(params.callbackUrl)
    ? params.callbackUrl[0]
    : params.callbackUrl;
  const callbackUrl = safeCallbackPath(rawCallback);

  const user = await getOptionalUser();
  if (user) {
    redirect(callbackUrl);
  }

  const errorMessage = resolveErrorMessage(params.error);
  const missingVars = getMissingAuthEnvVars();
  const isConfigured = missingVars.length === 0;

  return (
    <div className="animate-fade-up rounded-3xl border border-white/[0.08] bg-card/85 p-7 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)] backdrop-blur-md sm:p-8">
      <div className="flex flex-col items-center text-center">
        <BrandMark
          size="lg"
          className="mb-5 shadow-[0_0_60px_-18px_oklch(0.84_0.135_163/45%)]"
        />
        <h1 className="text-[1.45rem] font-semibold tracking-[-0.025em] text-foreground">
          Sign in to Argus
        </h1>
        <p className="mt-2 max-w-[300px] text-[13.5px] leading-relaxed text-muted-foreground">
          Research, with sources. Continue with Google to save and isolate your
          conversations.
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-2xl border border-red-400/20 bg-red-500/[0.08] px-3.5 py-3 text-[12.5px] leading-relaxed text-red-200"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {!isConfigured && (
        <div
          role="status"
          className="mt-6 rounded-2xl border border-amber-400/20 bg-amber-500/[0.07] px-3.5 py-3 text-[12px] leading-relaxed text-amber-100/90"
        >
          <p className="font-medium text-amber-200">Google sign-in isn&apos;t configured yet</p>
          <p className="mt-1 text-amber-100/75">
            Set{" "}
            <span className="font-mono text-[11px] text-amber-200">
              {missingVars.join(", ")}
            </span>{" "}
            in your <span className="font-mono text-[11px]">.env</span> file and restart
            the server.
          </p>
        </div>
      )}

      <div className="mt-7">
        <GoogleSignInButton callbackUrl={callbackUrl} disabled={!isConfigured} />
      </div>

      <div className="mt-6 flex items-center justify-center gap-2 border-t border-white/[0.07] pt-5 text-[11.5px] leading-tight text-muted-foreground/70">
        <ShieldCheck className="size-3.5 shrink-0 text-brand/75" aria-hidden="true" />
        <span>Your conversations stay private to your Google account.</span>
      </div>
    </div>
  );
}

function LoginCardSkeleton() {
  return (
    <div
      aria-busy="true"
      className="rounded-3xl border border-white/[0.08] bg-card/85 p-7 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)] sm:p-8"
    >
      <div className="flex flex-col items-center">
        <Skeleton className="mb-5 size-14 rounded-2xl bg-white/[0.06]" />
        <Skeleton className="h-6 w-40 bg-white/[0.06]" />
        <Skeleton className="mt-3 h-3.5 w-60 bg-white/[0.04]" />
        <Skeleton className="mt-2 h-3.5 w-44 bg-white/[0.04]" />
        <Skeleton className="mt-7 h-11 w-full rounded-xl bg-white/[0.08]" />
        <Skeleton className="mt-6 h-3.5 w-52 bg-white/[0.04]" />
      </div>
    </div>
  );
}
