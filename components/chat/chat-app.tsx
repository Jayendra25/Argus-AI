"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, Eraser, Menu } from "lucide-react";
import { UserMenu } from "@/components/auth/user-menu";
import { Composer } from "@/components/chat/composer";
import { EmptyState } from "@/components/chat/empty-state";
import {
  AssistantMessage,
  ErrorCard,
  LiveAssistantMessage,
  PendingUserMessage,
  RegenerateResponseButton,
  UserMessage,
} from "@/components/chat/message-item";
import { ResearchBadge } from "@/components/chat/research-badge";
import { Sidebar } from "@/components/chat/sidebar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useChat } from "@/hooks/use-chat";
import type { UserProfile } from "@/types/chat";

export function ChatApp({ user }: { user: UserProfile }) {
  const chat = useChat();
  const {
    startNewChat,
    selectConversation,
    clearConversation,
    regenerate,
    sendMessage,
    retryStandalone,
    retryLoadConversation,
    dismissStandaloneError,
    dismissTurnError,
    setDraft,
    setResearchMode,
    stop,
  } = chat;

  const [mobileOpen, setMobileOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Auto-scroll follows new output until the user scrolls up to read.
  const autoScrollRef = useRef(true);

  const focusComposer = useCallback(() => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) {
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    autoScrollRef.current = nearBottom;
    setAtBottom((previous) => (previous === nearBottom ? previous : nearBottom));
  }, []);

  const scrollToLatest = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    autoScrollRef.current = true;
    setAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);

  const handleNewChat = useCallback(() => {
    autoScrollRef.current = true;
    setAtBottom(true);
    startNewChat();
    setMobileOpen(false);
    focusComposer();
  }, [focusComposer, startNewChat]);

  const handleSelectConversation = useCallback(
    (id: string) => {
      autoScrollRef.current = true;
      setAtBottom(true);
      selectConversation(id);
      setMobileOpen(false);
    },
    [selectConversation],
  );

  const handleSend = useCallback(
    (text?: string) => {
      autoScrollRef.current = true;
      setAtBottom(true);
      sendMessage(text);
    },
    [sendMessage],
  );

  const handlePrompt = useCallback(
    (prompt: string) => {
      autoScrollRef.current = true;
      setAtBottom(true);
      sendMessage(prompt);
    },
    [sendMessage],
  );

  const handleRegenerate = useCallback(() => {
    autoScrollRef.current = true;
    setAtBottom(true);
    regenerate();
  }, [regenerate]);

  const handleClear = useCallback(() => {
    autoScrollRef.current = true;
    setAtBottom(true);
    void clearConversation();
  }, [clearConversation]);

  // ⌘K / Ctrl+K starts a new chat.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewChat]);

  // Keep the browser tab title in sync with the open conversation.
  useEffect(() => {
    document.title = chat.activeId
      ? `${chat.activeTitle} · Argus`
      : "Argus — Research, with sources.";
  }, [chat.activeId, chat.activeTitle]);

  const liveContentLength = chat.live?.content.length ?? 0;
  const liveStatusLabel = chat.live?.status?.label ?? "";
  const liveSourceCount = chat.live?.sources.length ?? 0;
  const scrollKey = [
    chat.activeId ?? "new",
    chat.conversationLoading ? "loading" : "ready",
    chat.messages.length,
    chat.optimisticUser ? chat.optimisticUser.content.length : 0,
    chat.live ? 1 : 0,
    liveContentLength,
    liveStatusLabel,
    liveSourceCount,
    chat.turnError ? 1 : 0,
    chat.standaloneError ? 1 : 0,
  ].join("|");

  // Follow the newest content while the user is at the bottom of the thread.
  useEffect(() => {
    if (!autoScrollRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollKey]);

  const hasConversation = chat.activeId !== null;
  const hasMessages = chat.messages.length > 0;
  const hasLiveTurn = chat.live !== null || chat.optimisticUser !== null;
  const showEmptyState =
    !chat.conversationLoading &&
    !chat.conversationLoadError &&
    !hasMessages &&
    !hasLiveTurn &&
    !chat.standaloneError;

  const lastMessage = chat.messages.at(-1);
  const showTrailingUserActions =
    lastMessage?.role === "user" &&
    !chat.optimisticUser &&
    !chat.live &&
    !chat.conversationLoading &&
    !chat.standaloneError;

  const sidebarProps = {
    user,
    conversations: chat.conversations,
    loading: chat.conversationsLoading,
    activeId: chat.activeId,
    disabled: chat.isStreaming,
    onNewChat: handleNewChat,
    onSelect: handleSelectConversation,
    onRename: chat.renameConversation,
    onDelete: chat.deleteConversation,
  };

  const composerDisabled =
    chat.conversationLoading || Boolean(chat.conversationLoadError);

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
        {/* Desktop sidebar */}
        <aside className="hidden h-full w-[286px] shrink-0 border-r border-sidebar-border md:block">
          <Sidebar {...sidebarProps} />
        </aside>

        {/* Mobile sidebar */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent
            side="left"
            showCloseButton={false}
            className="w-[88vw] max-w-[320px] gap-0 border-r border-sidebar-border bg-sidebar p-0 sm:max-w-[320px]"
          >
            <SheetTitle className="sr-only">Conversation history</SheetTitle>
            <SheetDescription className="sr-only">
              Browse, rename, or delete your saved conversations.
            </SheetDescription>
            <Sidebar {...sidebarProps} onClose={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>

        {/* Main column */}
        <main className="relative flex h-full min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.055] bg-background/85 px-3 backdrop-blur-md sm:px-5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open conversation history"
              className="inline-flex size-9 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 md:hidden"
            >
              <Menu className="size-[18px]" aria-hidden="true" />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h1 className="truncate text-[13.5px] font-medium tracking-tight text-foreground/90">
                {hasConversation ? chat.activeTitle : "New chat"}
              </h1>
              {chat.researchMode && <ResearchBadge className="hidden sm:inline-flex" />}
            </div>

            {hasConversation && !chat.conversationLoadError && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={
                      !hasMessages || chat.isStreaming || chat.conversationLoading
                    }
                    aria-label="Clear conversation"
                    className="inline-flex size-9 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
                  >
                    <Eraser className="size-4" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {hasMessages ? "Clear conversation" : "Nothing to clear"}
                </TooltipContent>
              </Tooltip>
            )}

            <UserMenu user={user} variant="compact" className="md:hidden" />
          </header>

          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="scrollbar-thin h-full overflow-y-auto overscroll-contain"
            >
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 sm:px-6">
                {chat.conversationLoadError ? (
                  <div className="flex flex-1 flex-col items-center justify-center py-10">
                    <ErrorCard
                      className="w-full max-w-lg"
                      title="Couldn't load this conversation"
                      message={chat.conversationLoadError}
                      onRetry={retryLoadConversation}
                    />
                    <button
                      type="button"
                      onClick={handleNewChat}
                      className="mt-4 text-[12.5px] text-muted-foreground underline decoration-white/20 underline-offset-4 transition-colors hover:text-foreground"
                    >
                      Start a new chat instead
                    </button>
                  </div>
                ) : chat.conversationLoading && !hasMessages ? (
                  <ConversationSkeleton />
                ) : showEmptyState ? (
                  <EmptyState
                    onSelectPrompt={handlePrompt}
                    disabled={chat.isStreaming || composerDisabled}
                  />
                ) : (
                  <div className="flex-1 space-y-8 py-7 sm:py-9">
                    {chat.messages.map((message, index) => {
                      if (message.role === "user") {
                        return <UserMessage key={message.id} message={message} />;
                      }
                      const isLast = index === chat.messages.length - 1;
                      return (
                        <AssistantMessage
                          key={message.id}
                          message={message}
                          showRegenerate={
                            isLast &&
                            !hasLiveTurn &&
                            !chat.isStreaming &&
                            !chat.turnError &&
                            !chat.standaloneError
                          }
                          actionsDisabled={chat.isStreaming}
                          onRegenerate={handleRegenerate}
                        />
                      );
                    })}

                    {showTrailingUserActions &&
                      (chat.turnError ? (
                        <ErrorCard
                          title={
                            chat.turnError.code === "CONFIG_ERROR"
                              ? "Argus isn't fully configured yet"
                              : "Couldn't complete this response"
                          }
                          message={chat.turnError.message}
                          onRetry={
                            chat.turnError.retryable ? handleRegenerate : undefined
                          }
                          retryLabel="Try again"
                          onDismiss={dismissTurnError}
                        />
                      ) : (
                        <RegenerateResponseButton
                          onClick={handleRegenerate}
                          disabled={chat.isStreaming}
                        />
                      ))}

                    {chat.standaloneError && (
                      <ErrorCard
                        title={
                          chat.standaloneError.attempt?.regenerate
                            ? "Couldn't regenerate the response"
                            : chat.standaloneError.code === "CONFIG_ERROR"
                              ? "Argus isn't fully configured yet"
                              : "Couldn't send your message"
                        }
                        message={chat.standaloneError.message}
                        onRetry={
                          chat.standaloneError.retryable &&
                          chat.standaloneError.attempt
                            ? retryStandalone
                            : undefined
                        }
                        onDismiss={dismissStandaloneError}
                      />
                    )}

                    {chat.optimisticUser && (
                      <PendingUserMessage content={chat.optimisticUser.content} />
                    )}

                    {chat.live && (
                      <LiveAssistantMessage
                        live={chat.live}
                        researchMode={chat.researchMode}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            {!atBottom && (
              <button
                type="button"
                onClick={scrollToLatest}
                className="absolute bottom-4 left-1/2 z-10 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/[0.1] bg-card/95 px-3 text-xs font-medium text-foreground shadow-lg shadow-black/40 backdrop-blur transition-all hover:border-white/[0.18] hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25"
              >
                <ArrowDown className="size-3.5" aria-hidden="true" />
                Latest
              </button>
            )}
          </div>

          <Composer
            draft={chat.draft}
            onDraftChange={setDraft}
            onSend={() => handleSend()}
            onStop={stop}
            isStreaming={chat.isStreaming}
            researchMode={chat.researchMode}
            onToggleResearch={setResearchMode}
            disabled={composerDisabled}
            textareaRef={textareaRef}
          />
        </main>
      </div>
    </TooltipProvider>
  );
}

function ConversationSkeleton() {
  return (
    <div className="flex-1 py-9" role="status" aria-live="polite">
      <span className="sr-only">Loading conversation</span>
      <div className="flex items-start gap-3" aria-hidden="true">
        <Skeleton className="size-7 rounded-[9px] bg-white/[0.05]" />
        <div className="flex-1 space-y-3 pt-1">
          <Skeleton className="h-3.5 w-28 bg-white/[0.05]" />
          <Skeleton className="h-3.5 w-[92%] bg-white/[0.04]" />
          <Skeleton className="h-3.5 w-[78%] bg-white/[0.04]" />
          <Skeleton className="h-3.5 w-[56%] bg-white/[0.04]" />
        </div>
      </div>
      <div
        className="ml-auto mt-10 h-14 w-[58%] rounded-2xl bg-white/[0.04]"
        aria-hidden="true"
      />
    </div>
  );
}
