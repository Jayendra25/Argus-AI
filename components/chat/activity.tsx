import { BookOpen, Brain, Layers, PenLine, Search, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StreamPhase } from "@/types/chat";

export interface ActivityStatus {
  phase: StreamPhase;
  label: string;
  queries?: string[];
}

const PHASE_ICONS: Record<StreamPhase, LucideIcon> = {
  thinking: Brain,
  searching: Search,
  analyzing: Layers,
  reviewing: BookOpen,
  writing: PenLine,
};

/**
 * Live progress indicator shown while the agent is planning, searching,
 * analysing, reviewing, or writing — before the first answer token arrives.
 */
export function ActivityIndicator({
  status,
  compact = false,
}: {
  status: ActivityStatus | null;
  compact?: boolean;
}) {
  const phase = status?.phase ?? "thinking";
  const label = status?.label ?? "Thinking";
  const Icon = PHASE_ICONS[phase] ?? Brain;
  const queries = status?.queries ?? [];

  return (
    <div
      className={cn("flex flex-col gap-2.5", compact && "gap-1.5")}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2.5 text-[13.5px]">
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.035] text-brand">
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <span className="shimmer-text font-medium">{label}</span>
      </div>
      {queries.length > 0 && (
        <ul className={cn("ml-[38px] space-y-1.5", compact && "hidden sm:block")}>
          {queries.map((query, index) => (
            <li
              key={`${index}-${query}`}
              className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted-foreground animate-fade-in"
            >
              <Search className="mt-[3px] size-3 shrink-0 opacity-50" aria-hidden="true" />
              <span className="min-w-0 break-words">&ldquo;{query}&rdquo;</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
