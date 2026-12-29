"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { signInWithGoogle } from "@/lib/auth/actions";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.07H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      />
    </svg>
  );
}

export function GoogleSignInButton({
  callbackUrl = "/",
  disabled = false,
}: {
  callbackUrl?: string;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();

  const handleClick = () => {
    if (pending || disabled) return;
    startTransition(async () => {
      await signInWithGoogle(callbackUrl);
    });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending || disabled}
      className="flex h-11 w-full items-center justify-center gap-3 rounded-xl bg-white px-4 text-[14px] font-medium text-[#111113] shadow-sm transition-all duration-150 hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/55 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-55"
    >
      {pending ? (
        <Loader2 className="size-[18px] animate-spin text-[#111113]" aria-hidden="true" />
      ) : (
        <GoogleIcon />
      )}
      <span>{pending ? "Redirecting to Google…" : "Continue with Google"}</span>
    </button>
  );
}
