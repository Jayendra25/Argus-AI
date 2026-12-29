"use client";

import { useTransition } from "react";
import { ChevronsUpDown, Loader2, LogOut } from "lucide-react";
import { UserAvatar } from "@/components/auth/user-avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOutUser } from "@/lib/auth/actions";
import { cn } from "@/lib/utils";
import type { UserProfile } from "@/types/chat";

export function UserMenu({
  user,
  variant = "sidebar",
  className,
}: {
  user: UserProfile;
  variant?: "sidebar" | "compact";
  className?: string;
}) {
  const [signingOut, startSignOut] = useTransition();

  const displayName = user.name?.trim() || user.email?.trim() || "Account";
  const displayEmail = user.email?.trim() || null;

  const handleSignOut = (event: Event) => {
    event.preventDefault();
    if (signingOut) return;
    startSignOut(async () => {
      await signOutUser();
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "compact" ? (
          <button
            type="button"
            aria-label={`Account menu for ${displayName}`}
            className={cn(
              "inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25",
              className,
            )}
          >
            <UserAvatar user={user} size="sm" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Account menu for ${displayName}`}
            className={cn(
              "group flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-white/[0.055] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 data-[state=open]:bg-white/[0.065]",
              className,
            )}
          >
            <UserAvatar user={user} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium leading-tight text-foreground/95">
                {displayName}
              </span>
              {displayEmail && displayEmail !== displayName && (
                <span className="mt-0.5 block truncate text-[11px] leading-tight text-muted-foreground/75">
                  {displayEmail}
                </span>
              )}
            </span>
            <ChevronsUpDown
              className="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-muted-foreground"
              aria-hidden="true"
            />
          </button>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align={variant === "compact" ? "end" : "start"}
        side={variant === "compact" ? "bottom" : "top"}
        sideOffset={8}
        className={cn(
          variant === "compact"
            ? "w-64"
            : "w-(--radix-dropdown-menu-trigger-width) min-w-60",
        )}
      >
        <div className="flex items-center gap-2.5 px-2 py-2">
          <UserAvatar user={user} size="md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium leading-tight text-foreground">
              {displayName}
            </p>
            {displayEmail && (
              <p className="mt-0.5 truncate text-[11.5px] leading-tight text-muted-foreground">
                {displayEmail}
              </p>
            )}
          </div>
        </div>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          variant="destructive"
          disabled={signingOut}
          onSelect={handleSignOut}
          className="cursor-pointer gap-2 px-2 py-2 text-[13px]"
        >
          {signingOut ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <LogOut className="size-3.5" aria-hidden="true" />
          )}
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
