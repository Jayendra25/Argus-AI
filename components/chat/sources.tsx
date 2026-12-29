import { ArrowUpRight, Globe, Link2 } from "lucide-react";
import type { Source } from "@/types/chat";

/**
 * Sources captured from Tavily search results this turn. Each card is
 * addressable as `#source-S1` so inline citation markers can jump to it.
 */
export function SourcesList({ sources }: { sources: Source[] }) {
  if (sources.length === 0) return null;

  return (
    <section aria-label="Sources" className="mt-6">
      <div className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Link2 className="size-3.5 text-brand" aria-hidden="true" />
        <span>Sources</span>
        <span className="font-normal tracking-normal text-muted-foreground/60">
          ({sources.length})
        </span>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {sources.map((source) => (
          <li key={source.id} className="min-w-0">
            <a
              id={`source-${source.id}`}
              href={source.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              title={source.url}
              className="source-card group flex h-full items-start gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-3 transition-all duration-150 hover:border-white/[0.15] hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <span className="mt-px inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-md border border-brand/20 bg-brand/10 px-1 font-mono text-[10px] font-semibold text-brand">
                {source.id}
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground/90 transition-colors group-hover:text-white">
                  {source.title}
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <Globe className="size-3 shrink-0 opacity-70" aria-hidden="true" />
                  <span className="truncate">{source.domain}</span>
                  {source.publishedDate ? (
                    <>
                      <span className="opacity-40" aria-hidden="true">
                        ·
                      </span>
                      <span className="shrink-0">{source.publishedDate}</span>
                    </>
                  ) : null}
                </span>
              </span>
              <ArrowUpRight
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/40 transition-all duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand"
                aria-hidden="true"
              />
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
