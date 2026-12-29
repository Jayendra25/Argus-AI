import { Telescope } from "lucide-react";
import { cn } from "@/lib/utils";

/** Small pill shown on answers that were produced in Research mode. */
export function ResearchBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-brand",
        className,
      )}
    >
      <Telescope className="size-3" aria-hidden="true" />
      Research
    </span>
  );
}
