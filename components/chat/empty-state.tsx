"use client";

import {
  BookOpen,
  Compass,
  Feather,
  Layers,
  Sparkles,
  Telescope,
  type LucideIcon,
} from "lucide-react";
import { BrandMark } from "@/components/chat/brand-mark";

interface ExamplePrompt {
  icon: LucideIcon;
  label: string;
  prompt: string;
}

const EXAMPLE_PROMPTS: ExamplePrompt[] = [
  {
    icon: BookOpen,
    label: "Explain",
    prompt: "Explain how RAG works.",
  },
  {
    icon: Telescope,
    label: "Research",
    prompt: "Research the latest developments in AI agents.",
  },
  {
    icon: Layers,
    label: "Compare",
    prompt:
      "Compare LangChain and LlamaIndex with their advantages and disadvantages.",
  },
  {
    icon: Sparkles,
    label: "What's new",
    prompt: "What are the latest updates in Next.js?",
  },
  {
    icon: Compass,
    label: "Evaluate",
    prompt: "Find the best open-source LLMs available today and compare them.",
  },
  {
    icon: Feather,
    label: "Trade-offs",
    prompt: "What are the trade-offs between SQL and NoSQL databases?",
  },
];

export function EmptyState({
  onSelectPrompt,
  disabled = false,
}: {
  onSelectPrompt: (prompt: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-10 sm:py-14">
      <div className="animate-fade-up flex w-full max-w-2xl flex-col items-center text-center">
        <BrandMark size="lg" className="mb-6 shadow-[0_0_60px_-18px_oklch(0.84_0.135_163/45%)]" />
        <h2 className="text-balance text-[1.7rem] font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[2rem]">
          What should we look into?
        </h2>
        <p className="mt-3 max-w-lg text-balance text-[14.5px] leading-relaxed text-muted-foreground">
          Ask a question and Argus answers directly when it can. When the answer depends on
          current or external information, it searches the web, cites its sources, and shows
          you every link it used.
        </p>

        <div className="mt-8 grid w-full gap-2.5 text-left sm:grid-cols-2">
          {EXAMPLE_PROMPTS.map((example, index) => {
            const Icon = example.icon;
            return (
              <button
                key={example.prompt}
                type="button"
                disabled={disabled}
                onClick={() => onSelectPrompt(example.prompt)}
                style={{ animationDelay: `${60 + index * 40}ms` }}
                className="group animate-fade-up flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.022] px-4 py-3.5 text-left transition-all duration-200 hover:-translate-y-px hover:border-white/[0.14] hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.035] text-muted-foreground transition-colors group-hover:border-brand/25 group-hover:bg-brand/10 group-hover:text-brand">
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70">
                    {example.label}
                  </span>
                  <span className="mt-0.5 block text-[13.5px] leading-snug text-foreground/90">
                    {example.prompt}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <p className="mt-7 flex items-center gap-2 text-[12px] leading-relaxed text-muted-foreground/70">
          <Telescope className="size-3.5 shrink-0 text-brand/80" aria-hidden="true" />
          <span>
            Turn on <span className="font-medium text-foreground/80">Research</span> in the
            composer for multi-step research and a structured report.
          </span>
        </p>
      </div>
    </div>
  );
}
