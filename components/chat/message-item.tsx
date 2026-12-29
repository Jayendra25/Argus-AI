"use client";

import { memo, useMemo, useState } from "react";
import {
  Check,
  Copy,
  OctagonX,
  RotateCcw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { ActivityIndicator, type ActivityStatus } from "@/components/chat/activity";
import { BrandMark } from "@/components/chat/brand-mark";
import { Markdown } from "@/components/chat/markdown";
import { ResearchBadge } from "@/components/chat/research-badge";
import { SourcesList } from "@/components/chat/sources";
import { copyToClipboard } from "@/lib/client/clipboard";
import { formatClockTime, formatTimestamp } from "@/lib/client/format";
import { cn } from "@/lib/utils";
import type { ChatMessage, Source } from "@/types/chat";

/* -------------------------------------------------------------------------- */
/* Shared header                                                              */
/* -------------------------------------------------------------------------- */

function AssistantHeader({
  researchMode,
  createdAt,
  streaming = false,
}: {
  researchMode: boolean;
  createdAt?: string;
  streaming?: boolean;
}) {
  return (
    <header className="mb-3 flex items-center gap-2">
      <BrandMark size="sm" />
      <span className="text-[13px] font-medium tracking-tight text-foreground/90">Argus</span>
      {researchMode && <ResearchBadge />}
      {streaming ? (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="size-1.5 animate-breathe rounded-full bg-brand" aria-hidden="true" />
          Working
        </span>
      ) : createdAt ? (
        <time
          className="ml-auto text-[11px] text-muted-foreground/60"
          dateTime={createdAt}
          title={formatTimestamp(createdAt)}
        >
          {formatClockTime(createdAt)}
        </time>
      ) : null}
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/* Notices & errors                                                           */
/* -------------------------------------------------------------------------- */

export function NoticeList({ notices }: { notices: string[] }) {
  if (notices.length === 0) return null;
  return (
    <div className="mt-4 space-y-2">
      {notices.map((notice) => (
        <div
          key={notice}
          className="flex items-start gap-2.5 rounded-xl border border-amber-400/20 bg-amber-400/[0.055] px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-50/80"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <p>{notice}</p>
        </div>
      ))}
    </div>
  );
}

export function ErrorCard({
  title,
  message,
  onRetry,
  retryLabel = "Try again",
  onDismiss,
  className,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "animate-fade-up flex items-start gap-3 rounded-2xl border border-red-400/20 bg-red-400/[0.055] px-4 py-3.5",
        className,
      )}
    >
      <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-red-400/25 bg-red-400/10 text-red-300">
        <OctagonX className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-red-50/95">{title}</p>
        <p className="mt-0.5 break-words text-[13px] leading-relaxed text-red-100/70">{message}</p>
        {(onRetry || onDismiss) && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.06] px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-white/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {retryLabel}
              </button>
            )}
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-red-100/60 transition-colors hover:bg-white/[0.06] hover:text-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25"
              >
                <X className="size-3.5" aria-hidden="true" />
                Dismiss
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* User messages                                                              */
/* -------------------------------------------------------------------------- */

function UserBubble({ content }: { content: string }) {
  return (
    <div className="max-w-[88%] rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.065] px-4 py-2.5 text-[15px] leading-relaxed text-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] sm:max-w-[80%]">
      <p className="whitespace-pre-wrap break-words">{content}</p>
    </div>
  );
}

export const UserMessage = memo(function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex animate-fade-up flex-col items-end gap-1.5">
      <UserBubble content={message.content} />
      <time
        className="pr-1 text-[11px] text-muted-foreground/55"
        dateTime={message.createdAt}
        title={formatTimestamp(message.createdAt)}
      >
        {formatClockTime(message.createdAt)}
      </time>
    </div>
  );
});

/** Optimistic bubble shown while the user message is being saved and answered. */
export function PendingUserMessage({ content }: { content: string }) {
  return (
    <div className="flex animate-fade-up flex-col items-end gap-1.5">
      <UserBubble content={content} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Assistant messages                                                         */
/* -------------------------------------------------------------------------- */

function ActionButton({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

export interface AssistantMessageProps {
  message: ChatMessage;
  /** Regenerate is only offered for the newest answer in the conversation. */
  showRegenerate: boolean;
  actionsDisabled?: boolean;
  onRegenerate: () => void;
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  showRegenerate,
  actionsDisabled,
  onRegenerate,
}: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);
  const sourceIds = useMemo(
    () => message.sources.map((source) => source.id),
    [message.sources],
  );

  const handleCopy = async () => {
    const ok = await copyToClipboard(message.content);
    if (!ok) {
      toast.error("Couldn't copy the response");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <article className="animate-fade-up">
      <AssistantHeader researchMode={message.researchMode} createdAt={message.createdAt} />
      <Markdown content={message.content} sourceIds={sourceIds} />
      <SourcesList sources={message.sources} />
      <div className="-ml-2 mt-4 flex items-center gap-0.5">
        <ActionButton
          icon={copied ? Check : Copy}
          label={copied ? "Copied" : "Copy"}
          onClick={() => void handleCopy()}
        />
        {showRegenerate && (
          <ActionButton
            icon={RotateCcw}
            label="Regenerate"
            onClick={onRegenerate}
            disabled={actionsDisabled}
          />
        )}
      </div>
    </article>
  );
});

export interface LiveAssistantState {
  content: string;
  sources: Source[];
  notices: string[];
  status: ActivityStatus | null;
}

/** The assistant turn currently being streamed. */
export function LiveAssistantMessage({
  live,
  researchMode,
}: {
  live: LiveAssistantState;
  researchMode: boolean;
}) {
  const sourceIds = useMemo(() => live.sources.map((source) => source.id), [live.sources]);
  const hasContent = live.content.trim().length > 0;
  const showInlineActivity =
    hasContent && live.status !== null && live.status.phase !== "writing";

  return (
    <article className="animate-fade-up">
      <AssistantHeader researchMode={researchMode} streaming />
      {!hasContent && <ActivityIndicator status={live.status} />}
      {hasContent && <Markdown content={live.content} sourceIds={sourceIds} />}
      {showInlineActivity && (
        <div className="mt-4">
          <ActivityIndicator status={live.status} compact />
        </div>
      )}
      <NoticeList notices={live.notices} />
      <SourcesList sources={live.sources} />
    </article>
  );
}

/** Subtle prompt shown when a conversation ends with an unanswered user message. */
export function RegenerateResponseButton({
  onClick,
  disabled,
  label = "Regenerate response",
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="animate-fade-up">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.03] px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.07] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <RotateCcw className="size-3.5" aria-hidden="true" />
        {label}
      </button>
    </div>
  );
}
