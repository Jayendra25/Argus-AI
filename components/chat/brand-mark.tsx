import { cn } from "@/lib/utils";

const SIZES = {
  sm: { box: "size-7 rounded-[9px]", icon: "size-4" },
  md: { box: "size-8 rounded-[10px]", icon: "size-[18px]" },
  lg: { box: "size-14 rounded-2xl", icon: "size-8" },
} as const;

/**
 * Argus mark: an eye (Argus Panoptes, the many-eyed watcher) with a mint pupil.
 * Decorative only — always pair it with a text label nearby.
 */
export function BrandMark({
  size = "md",
  className,
}: {
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const dims = SIZES[size];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center border border-white/10 bg-gradient-to-b from-white/[0.1] to-white/[0.02] text-white/90 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]",
        dims.box,
        className,
      )}
    >
      <svg viewBox="0 0 24 24" fill="none" className={dims.icon}>
        <path
          d="M2.6 12c2.3-4.2 5.7-6.4 9.4-6.4s7.1 2.2 9.4 6.4c-2.3 4.2-5.7 6.4-9.4 6.4S4.9 16.2 2.6 12Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="12" cy="12" r="1.25" fill="var(--brand)" />
      </svg>
    </span>
  );
}
