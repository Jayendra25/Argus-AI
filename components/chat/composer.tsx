"use client";

import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp, Square, Telescope } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { MAX_MESSAGE_LENGTH } from "@/types/chat";

const MAX_TEXTAREA_HEIGHT = 220;

export interface ComposerProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  isStreaming: boolean;
  researchMode: boolean;
  onToggleResearch: (value: boolean) => void;
  disabled?: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

export function Composer({
  draft,
  onDraftChange,
  onSend,
  onStop,
  isStreaming,
  researchMode,
  onToggleResearch,
  disabled = false,
  textareaRef,
}: ComposerProps) {
  const trimmed = draft.trim();
  const canSend = trimmed.length > 0 && !isStreaming && !disabled;
  const showCounter = draft.length > MAX_MESSAGE_LENGTH - 400;
  const controlsDisabled = isStreaming || disabled;

  // Auto-grow the textarea up to a fixed maximum height.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden";
  }, [draft, textareaRef]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSend) onSend();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    // Never intercept Enter while an IME is composing (Japanese, Chinese, Korean, …).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <div className="shrink-0 px-3 pb-3 pt-1.5 sm:px-6 sm:pb-5 sm:pt-2">
      <div className="mx-auto w-full max-w-3xl">
        <form
          onSubmit={handleSubmit}
          className={cn(
            "rounded-[22px] border bg-card/95 shadow-[0_18px_50px_-18px_rgba(0,0,0,0.75)] backdrop-blur transition-colors duration-200",
            researchMode
              ? "border-brand/25 focus-within:border-brand/45"
              : "border-white/[0.09] focus-within:border-white/[0.18]",
          )}
        >
          <label htmlFor="composer-input" className="sr-only">
            Message Argus
          </label>
          <textarea
            id="composer-input"
            ref={textareaRef}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            maxLength={MAX_MESSAGE_LENGTH}
            disabled={disabled}
            autoComplete="off"
            placeholder={
              researchMode
                ? "Ask a research question — Argus will search, compare sources, and write a report…"
                : "Ask anything. Argus searches the web when it needs current information…"
            }
            className="block max-h-[220px] min-h-[52px] w-full resize-none overflow-y-hidden bg-transparent px-4 pb-1 pt-4 text-[15px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60 disabled:cursor-not-allowed disabled:opacity-60 sm:px-5"
          />

          <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1 sm:px-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={researchMode}
                    onClick={() => onToggleResearch(!researchMode)}
                    disabled={controlsDisabled}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50",
                      researchMode
                        ? "border-brand/35 bg-brand/[0.12] text-brand shadow-[0_0_0_3px_oklch(0.84_0.135_163/7%)]"
                        : "border-white/[0.09] bg-white/[0.03] text-muted-foreground hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-foreground",
                    )}
                  >
                    <Telescope className="size-3.5" aria-hidden="true" />
                    Research
                    {researchMode && (
                      <span
                        className="ml-0.5 size-1.5 animate-breathe rounded-full bg-brand"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" align="start" className="max-w-[250px] leading-relaxed">
                  Research mode runs deeper multi-step research, analyses the collected sources,
                  and writes a structured report with references.
                </TooltipContent>
              </Tooltip>
              <span className="hidden truncate text-[11.5px] text-muted-foreground/65 sm:inline">
                {researchMode
                  ? "Deep research · structured report"
                  : "Answers search the web only when needed"}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {showCounter && (
                <span
                  className={cn(
                    "text-[11px] tabular-nums",
                    draft.length >= MAX_MESSAGE_LENGTH
                      ? "text-red-300"
                      : "text-muted-foreground/65",
                  )}
                >
                  {draft.length.toLocaleString("en-US")} /{" "}
                  {MAX_MESSAGE_LENGTH.toLocaleString("en-US")}
                </span>
              )}

              {isStreaming ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={onStop}
                      aria-label="Stop generating"
                      className="inline-flex size-9 items-center justify-center rounded-full border border-white/[0.16] bg-white/[0.1] text-foreground transition-all hover:bg-white/[0.17] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                    >
                      <Square className="size-3.5 fill-current" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">Stop generating</TooltipContent>
                </Tooltip>
              ) : (
                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label="Send message"
                  className="inline-flex size-9 items-center justify-center rounded-full bg-white text-black transition-all duration-150 hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:bg-white/[0.12] disabled:text-white/30"
                >
                  <ArrowUp className="size-[18px]" strokeWidth={2.4} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </form>

        <p className="mt-2.5 hidden text-center text-[11.5px] text-muted-foreground/55 sm:block">
          Enter to send · Shift+Enter for a new line · Argus can make mistakes, so check the
          sources.
        </p>
      </div>
    </div>
  );
}
