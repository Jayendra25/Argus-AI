"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { UserProfile } from "@/types/chat";

function getInitials(user: Pick<UserProfile, "name" | "email">): string {
  const source = user.name?.trim() || user.email?.trim() || "";
  if (!source) return "U";

  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getSafeImageUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function UserAvatar({
  user,
  size = "sm",
  className,
}: {
  user: Pick<UserProfile, "name" | "email" | "image">;
  size?: "sm" | "md";
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const safeSrc = getSafeImageUrl(user.image);
  const showImage = Boolean(safeSrc && failedSrc !== safeSrc);

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/[0.12] bg-white/[0.07] font-semibold tracking-tight text-foreground/90 select-none",
        size === "sm" ? "size-7 text-[11px]" : "size-8 text-[11.5px]",
        className,
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeSrc!}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedSrc(safeSrc)}
        />
      ) : (
        <span aria-hidden="true">{getInitials(user)}</span>
      )}
    </span>
  );
}
