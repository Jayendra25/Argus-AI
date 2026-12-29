import { Suspense } from "react";
import { io } from "next/cache";
import { ChatApp } from "@/components/chat/chat-app";
import { Skeleton } from "@/components/ui/skeleton";
import { requirePageUser } from "@/lib/auth/session";

export default function Home() {
  return (
    <Suspense fallback={<AppLoadingShell />}>
      <AuthenticatedChat />
    </Suspense>
  );
}

async function AuthenticatedChat() {
  await io();
  const user = await requirePageUser();
  return <ChatApp user={user} />;
}

function AppLoadingShell() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-dvh w-full overflow-hidden bg-background text-foreground"
    >
      <span className="sr-only">Loading Argus</span>
      <aside className="hidden h-full w-[286px] shrink-0 border-r border-sidebar-border bg-sidebar p-4 md:flex md:flex-col">
        <div className="flex items-center gap-2.5 pb-4">
          <Skeleton className="size-8 rounded-[10px] bg-white/[0.06]" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-16 bg-white/[0.06]" />
            <Skeleton className="h-2.5 w-24 bg-white/[0.04]" />
          </div>
        </div>
        <Skeleton className="h-10 w-full rounded-xl bg-white/[0.05]" />
        <div className="mt-6 space-y-2.5">
          <Skeleton className="h-3 w-14 bg-white/[0.04]" />
          <Skeleton className="h-8 w-full rounded-lg bg-white/[0.04]" />
          <Skeleton className="h-8 w-[88%] rounded-lg bg-white/[0.04]" />
          <Skeleton className="h-8 w-[72%] rounded-lg bg-white/[0.04]" />
        </div>
        <div className="mt-auto border-t border-sidebar-border pt-3">
          <div className="flex items-center gap-2.5 px-1">
            <Skeleton className="size-8 rounded-full bg-white/[0.06]" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3 w-24 bg-white/[0.06]" />
              <Skeleton className="h-2.5 w-32 bg-white/[0.04]" />
            </div>
          </div>
        </div>
      </aside>
      <main className="flex flex-1 flex-col">
        <div className="h-14 border-b border-white/[0.055]" />
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="flex flex-col items-center">
            <Skeleton className="size-14 rounded-2xl bg-white/[0.05]" />
            <Skeleton className="mt-5 h-6 w-56 bg-white/[0.05]" />
            <Skeleton className="mt-3 h-3.5 w-80 max-w-full bg-white/[0.04]" />
          </div>
        </div>
      </main>
    </div>
  );
}
