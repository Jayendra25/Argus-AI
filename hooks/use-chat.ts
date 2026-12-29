"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ApiClientError,
  conversationsApi,
  isAbortError,
  toApiClientError,
} from "@/lib/client/api";
import { createSseParser } from "@/lib/client/sse";
import {
  MAX_MESSAGE_LENGTH,
  type ApiErrorCode,
  type ChatMessage,
  type ChatStreamEvent,
  type ConversationDetail,
  type ConversationSummary,
  type Source,
  type StreamPhase,
} from "@/types/chat";

export interface LiveStatus {
  phase: StreamPhase;
  label: string;
  queries?: string[];
}

/** Assistant turn currently being streamed (not persisted until `done`). */
export interface LiveAssistant {
  content: string;
  sources: Source[];
  notices: string[];
  status: LiveStatus | null;
}

export interface OptimisticUser {
  content: string;
  researchMode: boolean;
}

export interface TurnError {
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
}

export interface TurnAttempt {
  /** Present for a normal send; absent for regenerate/retry of a trailing user message. */
  message?: string;
  researchMode: boolean;
  regenerate: boolean;
}

export interface StandaloneError extends TurnError {
  /** The request to replay when the user presses Retry. */
  attempt: TurnAttempt | null;
}

/** Mutable bookkeeping for one streamed turn (mutated by SSE callbacks). */
interface TurnStreamState {
  conversationId?: string;
  receivedDone: boolean;
  streamError: TurnError | null;
  abortedByUser: boolean;
  meta: { userMessageId: number; conversationTitle: string } | null;
  done: { message: ChatMessage; conversationTitle: string } | null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  return "Something went wrong. Please try again.";
}

function sortSummaries(items: ConversationSummary[]): ConversationSummary[] {
  return [...items].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

function toSummary(detail: ConversationDetail): ConversationSummary {
  return {
    id: detail.id,
    title: detail.title,
    researchMode: detail.researchMode,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    messageCount: detail.messageCount,
  };
}

function syncUrl(conversationId: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (conversationId) url.searchParams.set("c", conversationId);
  else url.searchParams.delete("c");
  url.hash = "";
  window.history.replaceState(window.history.state, "", url.toString());
}

function isRetryableCode(code: ApiErrorCode): boolean {
  return !["UNAUTHORIZED", "NOT_FOUND", "AUTH_ERROR", "QUOTA_EXCEEDED", "ABORTED"].includes(code);
}

function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}`;
  const loginUrl = new URL("/login", window.location.origin);
  if (current !== "/" && current.startsWith("/") && !current.startsWith("//")) {
    loginUrl.searchParams.set("callbackUrl", current);
  }
  window.location.assign(loginUrl.toString());
}

function handleUnauthorized(error: unknown): boolean {
  if (error instanceof ApiClientError && error.code === "UNAUTHORIZED") {
    redirectToLogin();
    return true;
  }
  return false;
}

const INTERRUPTED_MESSAGE =
  "The connection was interrupted before the response finished. Please try again.";

export function useChat() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationLoadError, setConversationLoadError] = useState<string | null>(null);

  const [researchMode, setResearchModeState] = useState(false);
  const [draft, setDraftState] = useState("");

  const [isStreaming, setIsStreaming] = useState(false);
  const [live, setLive] = useState<LiveAssistant | null>(null);
  const [optimisticUser, setOptimisticUser] = useState<OptimisticUser | null>(null);
  const [turnError, setTurnError] = useState<TurnError | null>(null);
  const [standaloneError, setStandaloneError] = useState<StandaloneError | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  const activeIdRef = useRef<string | null>(null);
  const loadedConversationRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);

  const upsertConversation = useCallback((summary: ConversationSummary) => {
    setConversations((prev) => {
      const exists = prev.some((item) => item.id === summary.id);
      const next = exists
        ? prev.map((item) => (item.id === summary.id ? { ...item, ...summary } : item))
        : [summary, ...prev];
      return sortSummaries(next);
    });
  }, []);

  /** Immediately reflect a new/updated turn in the sidebar before the final refresh. */
  const touchConversation = useCallback(
    (update: { id: string; title: string; researchMode: boolean }) => {
      setConversations((prev) => {
        const now = new Date().toISOString();
        const exists = prev.some((item) => item.id === update.id);
        if (!exists) {
          return [
            {
              id: update.id,
              title: update.title,
              researchMode: update.researchMode,
              createdAt: now,
              updatedAt: now,
              messageCount: 1,
            },
            ...prev,
          ];
        }
        return sortSummaries(
          prev.map((item) =>
            item.id === update.id
              ? {
                  ...item,
                  title: update.title,
                  researchMode: update.researchMode,
                  updatedAt: now,
                  messageCount: Math.max(item.messageCount, 1),
                }
              : item,
          ),
        );
      });
    },
    [],
  );

  const refreshConversations = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setConversationsLoading(true);
      try {
        const list = await conversationsApi.list();
        setConversations(sortSummaries(list));
      } catch (error) {
        if (handleUnauthorized(error)) return;
        if (!silent) {
          toast.error("Couldn't load conversation history", {
            description: getErrorMessage(error),
          });
        }
      } finally {
        if (!silent) setConversationsLoading(false);
      }
    },
    [],
  );

  const loadConversation = useCallback(
    async (id: string, options: { initial?: boolean } = {}): Promise<void> => {
      if (streamingRef.current) return;

      const seq = ++loadSeqRef.current;
      activeIdRef.current = id;
      setActiveId(id);
      setConversationLoading(true);
      setConversationLoadError(null);
      setStandaloneError(null);
      setTurnError(null);
      setLive(null);
      setOptimisticUser(null);
      if (!options.initial) setMessages([]);
      syncUrl(id);

      try {
        const detail = await conversationsApi.get(id);
        if (seq !== loadSeqRef.current) return;
        loadedConversationRef.current = id;
        setMessages(detail.messages);
        setResearchModeState(detail.researchMode);
        upsertConversation(toSummary(detail));
      } catch (error) {
        if (seq !== loadSeqRef.current) return;
        if (handleUnauthorized(error)) return;
        if (error instanceof ApiClientError && error.code === "NOT_FOUND") {
          loadedConversationRef.current = null;
          activeIdRef.current = null;
          setActiveId(null);
          setMessages([]);
          setResearchModeState(false);
          setConversations((prev) => prev.filter((item) => item.id !== id));
          syncUrl(null);
          toast.error("Conversation not found", {
            description: "It may have been deleted. Starting a fresh chat instead.",
          });
        } else {
          setConversationLoadError(getErrorMessage(error));
        }
      } finally {
        if (seq === loadSeqRef.current) setConversationLoading(false);
      }
    },
    [upsertConversation],
  );

  /** Fetch the persisted conversation after a turn and apply it if it is still active. */
  const syncConversationAfterTurn = useCallback(
    async (conversationId: string): Promise<ConversationDetail | null> => {
      try {
        const detail = await conversationsApi.get(conversationId);
        upsertConversation(toSummary(detail));
        if (activeIdRef.current === conversationId) {
          setMessages(detail.messages);
        }
        return detail;
      } catch (error) {
        handleUnauthorized(error);
        return null;
      }
    },
    [upsertConversation],
  );

  // Initial load: sidebar history + `?c=<id>` deep link.
  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      try {
        const list = await conversationsApi.list();
        if (!cancelled) setConversations(sortSummaries(list));
      } catch (error) {
        if (handleUnauthorized(error)) return;
        if (!cancelled) {
          toast.error("Couldn't load conversation history", {
            description: getErrorMessage(error),
          });
        }
      } finally {
        if (!cancelled) setConversationsLoading(false);
      }
    };

    void loadInitial();

    const requestedId = new URLSearchParams(window.location.search).get("c");
    if (requestedId) {
      // Deferred so the deep-linked conversation loads as its own task rather
      // than triggering a synchronous cascading render from inside the effect.
      queueMicrotask(() => {
        void loadConversation(requestedId, { initial: true });
      });
    }

    return () => {
      cancelled = true;
    };
  }, [loadConversation]);

  // Abort any in-flight generation if the app unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runTurn = useCallback(
    async (attempt: TurnAttempt): Promise<void> => {
      if (streamingRef.current) return;

      const controller = new AbortController();
      abortRef.current = controller;
      streamingRef.current = true;
      setIsStreaming(true);
      setStandaloneError(null);
      setTurnError(null);
      setConversationLoadError(null);

      const isRegenerate = attempt.regenerate && attempt.message === undefined;
      const existingConversationId = activeIdRef.current ?? undefined;

      if (!isRegenerate && attempt.message) {
        setDraftState("");
        setOptimisticUser({ content: attempt.message, researchMode: attempt.researchMode });
      } else {
        // Regenerating: the trailing assistant answer is removed on the server too.
        setMessages((prev) => (prev.at(-1)?.role === "assistant" ? prev.slice(0, -1) : prev));
      }
      setLive({ content: "", sources: [], notices: [], status: null });

      const turn: TurnStreamState = {
        receivedDone: false,
        streamError: null,
        abortedByUser: false,
        meta: null,
        done: null,
      };

      let contentBuffer = "";
      let flushHandle: number | null = null;

      const flushContent = (): void => {
        if (flushHandle !== null) {
          cancelAnimationFrame(flushHandle);
          flushHandle = null;
        }
        if (contentBuffer.length === 0) return;
        const chunk = contentBuffer;
        contentBuffer = "";
        setLive((prev) => (prev ? { ...prev, content: prev.content + chunk } : prev));
      };

      const scheduleFlush = (): void => {
        if (flushHandle !== null) return;
        flushHandle = requestAnimationFrame(() => {
          flushHandle = null;
          flushContent();
        });
      };

      try {
        let response: Response | null = null;
        try {
          response = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...(existingConversationId ? { conversationId: existingConversationId } : {}),
              ...(isRegenerate ? { regenerate: true } : { message: attempt.message }),
              researchMode: attempt.researchMode,
            }),
            signal: controller.signal,
            cache: "no-store",
          });
        } catch (error) {
          if (controller.signal.aborted || isAbortError(error)) {
            turn.abortedByUser = true;
          } else {
            turn.streamError = {
              code: "NETWORK_ERROR",
              message: "Couldn't reach the server. Check your connection and try again.",
              retryable: true,
            };
          }
        }

        if (response && !response.ok) {
          // The request was rejected before streaming: nothing was persisted.
          const error = await toApiClientError(response);
          if (handleUnauthorized(error)) {
            setOptimisticUser(null);
            setLive(null);
            return;
          }
          if (attempt.message) setDraftState(attempt.message);
          setStandaloneError({
            code: error.code,
            message: error.message,
            retryable: isRetryableCode(error.code),
            attempt: error.code === "NOT_FOUND" ? null : attempt,
          });
          setOptimisticUser(null);
          setLive(null);
          // Regeneration optimistically removed the trailing answer; reload it.
          if (isRegenerate && existingConversationId) {
            void syncConversationAfterTurn(existingConversationId);
          }
          if (error.code === "NOT_FOUND") {
            void refreshConversations(true);
          }
          return;
        }

        if (response && response.ok) {
          if (!response.body) {
            turn.streamError = {
              code: "NETWORK_ERROR",
              message: "The server returned an empty response. Please try again.",
              retryable: true,
            };
          } else {
            const parser = createSseParser((event: ChatStreamEvent) => {
              switch (event.type) {
                case "meta": {
                  turn.conversationId = event.conversationId;
                  turn.meta = {
                    userMessageId: event.userMessageId,
                    conversationTitle: event.conversationTitle,
                  };
                  if (activeIdRef.current !== event.conversationId) {
                    activeIdRef.current = event.conversationId;
                    loadedConversationRef.current = event.conversationId;
                    setActiveId(event.conversationId);
                    syncUrl(event.conversationId);
                  }
                  touchConversation({
                    id: event.conversationId,
                    title: event.conversationTitle,
                    researchMode: event.researchMode,
                  });
                  break;
                }
                case "status": {
                  const status: LiveStatus = {
                    phase: event.phase,
                    label: event.label,
                    ...(event.queries && event.queries.length > 0
                      ? { queries: event.queries }
                      : {}),
                  };
                  setLive((prev) => (prev ? { ...prev, status } : prev));
                  break;
                }
                case "sources": {
                  const sources = event.sources;
                  setLive((prev) => (prev ? { ...prev, sources } : prev));
                  break;
                }
                case "notice": {
                  const notice = event.message;
                  setLive((prev) =>
                    prev && !prev.notices.includes(notice)
                      ? { ...prev, notices: [...prev.notices, notice] }
                      : prev,
                  );
                  break;
                }
                case "delta": {
                  contentBuffer += event.text;
                  scheduleFlush();
                  break;
                }
                case "done": {
                  turn.receivedDone = true;
                  turn.done = {
                    message: event.message,
                    conversationTitle: event.conversationTitle,
                  };
                  break;
                }
                case "error": {
                  turn.streamError = {
                    code: event.code,
                    message: event.message,
                    retryable: isRetryableCode(event.code),
                  };
                  break;
                }
              }
            });

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            try {
              while (!controller.signal.aborted) {
                const { value, done } = await reader.read();
                if (done) break;
                parser.push(decoder.decode(value, { stream: true }));
              }
              if (!controller.signal.aborted) {
                parser.push(decoder.decode());
                parser.flush();
              }
            } catch (error) {
              if (controller.signal.aborted || isAbortError(error)) {
                turn.abortedByUser = true;
              } else if (!turn.streamError) {
                turn.streamError = {
                  code: "NETWORK_ERROR",
                  message: INTERRUPTED_MESSAGE,
                  retryable: true,
                };
              }
            } finally {
              try {
                reader.releaseLock();
              } catch {
                // Already released.
              }
            }
          }
        }

        if (controller.signal.aborted) turn.abortedByUser = true;

        // A stream that closes without `done` or `error` was cut off.
        if (!turn.receivedDone && !turn.streamError && !turn.abortedByUser) {
          turn.streamError = {
            code: "NETWORK_ERROR",
            message: INTERRUPTED_MESSAGE,
            retryable: true,
          };
        }

        // --- Reconcile the UI with what was actually persisted --------------
        const conversationId = turn.conversationId ?? existingConversationId;

        if (!conversationId) {
          // No conversation was created server-side (the request never started).
          setOptimisticUser(null);
          setLive(null);
          const failure = turn.streamError;
          if (turn.abortedByUser) {
            // Stopped before the server accepted the message: give the draft back.
            if (attempt.message) setDraftState(attempt.message);
            return;
          }
          if (failure) {
            if (attempt.message) setDraftState(attempt.message);
            setStandaloneError({
              ...failure,
              attempt: isRetryableCode(failure.code) ? attempt : null,
            });
          }
          return;
        }

        const detail = await syncConversationAfterTurn(conversationId);

        if (!detail && turn.receivedDone && turn.done) {
          // The persisted answer arrived in `done` even though the refresh failed.
          const persisted = turn.done;
          if (activeIdRef.current === conversationId) {
            const userMessage: ChatMessage | null = attempt.message
              ? {
                  id: turn.meta?.userMessageId ?? Date.now(),
                  conversationId,
                  role: "user",
                  content: attempt.message,
                  researchMode: attempt.researchMode,
                  sources: [],
                  createdAt: new Date().toISOString(),
                }
              : null;
            setMessages((prev) => [
              ...prev,
              ...(userMessage ? [userMessage] : []),
              persisted.message,
            ]);
          }
          touchConversation({
            id: conversationId,
            title: persisted.conversationTitle,
            researchMode: attempt.researchMode,
          });
        } else if (!detail) {
          void refreshConversations(true);
        }

        setOptimisticUser(null);
        setLive(null);

        if (turn.abortedByUser) {
          if (attempt.message && !turn.meta) {
            // The server never acknowledged the message, so nothing was saved
            // for it: restore the draft rather than silently losing the text.
            setDraftState(attempt.message);
          }
          // Stopped by the user: the trailing user message offers "Regenerate".
          setTurnError(null);
          return;
        }

        const failure = turn.streamError;
        if (failure) {
          setTurnError(failure.code === "ABORTED" ? null : failure);
          return;
        }

        setTurnError(null);
      } finally {
        if (flushHandle !== null) cancelAnimationFrame(flushHandle);
        abortRef.current = null;
        streamingRef.current = false;
        setIsStreaming(false);
      }
    },
    [refreshConversations, syncConversationAfterTurn, touchConversation],
  );

  const sendMessage = useCallback(
    (rawText?: string): void => {
      if (streamingRef.current) return;
      const text = (rawText ?? draft).trim();
      if (!text) return;

      if (text.length > MAX_MESSAGE_LENGTH) {
        toast.error("Message is too long", {
          description: `Keep it under ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`,
        });
        return;
      }

      if (activeIdRef.current && loadedConversationRef.current !== activeIdRef.current) {
        toast.error("This conversation isn't loaded yet", {
          description: "Retry loading it or start a new chat.",
        });
        return;
      }

      void runTurn({ message: text, researchMode, regenerate: false });
    },
    [draft, researchMode, runTurn],
  );

  const regenerate = useCallback((): void => {
    if (streamingRef.current) return;
    const id = activeIdRef.current;
    if (!id) return;
    void runTurn({ researchMode, regenerate: true });
  }, [researchMode, runTurn]);

  const retryStandalone = useCallback((): void => {
    if (!standaloneError?.attempt || streamingRef.current) return;
    void runTurn(standaloneError.attempt);
  }, [runTurn, standaloneError]);

  const dismissStandaloneError = useCallback((): void => {
    setStandaloneError(null);
  }, []);

  const dismissTurnError = useCallback((): void => {
    setTurnError(null);
  }, []);

  const stop = useCallback((): void => {
    abortRef.current?.abort();
  }, []);

  const setResearchMode = useCallback((value: boolean): void => {
    if (streamingRef.current) return;
    setResearchModeState(value);
  }, []);

  const setDraft = useCallback((value: string): void => {
    setDraftState(value.slice(0, MAX_MESSAGE_LENGTH));
  }, []);

  const selectConversation = useCallback(
    (id: string): void => {
      if (streamingRef.current) return;
      if (loadedConversationRef.current === id && activeIdRef.current === id) return;
      void loadConversation(id);
    },
    [loadConversation],
  );

  const startNewChat = useCallback((): void => {
    if (streamingRef.current) return;
    loadSeqRef.current += 1;
    loadedConversationRef.current = null;
    activeIdRef.current = null;
    setActiveId(null);
    setMessages([]);
    setConversationLoading(false);
    setConversationLoadError(null);
    setResearchModeState(false);
    setStandaloneError(null);
    setTurnError(null);
    setLive(null);
    setOptimisticUser(null);
    syncUrl(null);
  }, []);

  const retryLoadConversation = useCallback((): void => {
    const id = activeIdRef.current;
    if (!id) {
      setConversationLoadError(null);
      return;
    }
    void loadConversation(id);
  }, [loadConversation]);

  const renameConversation = useCallback(
    async (id: string, title: string): Promise<boolean> => {
      const trimmed = title.trim();
      if (!trimmed) {
        toast.error("Title cannot be empty");
        return false;
      }
      try {
        const updated = await conversationsApi.rename(id, trimmed);
        upsertConversation(updated);
        toast.success("Conversation renamed");
        return true;
      } catch (error) {
        if (handleUnauthorized(error)) return false;
        toast.error("Couldn't rename conversation", {
          description: getErrorMessage(error),
        });
        return false;
      }
    },
    [upsertConversation],
  );

  const deleteConversation = useCallback(async (id: string): Promise<boolean> => {
    if (streamingRef.current) return false;
    try {
      await conversationsApi.remove(id);
      setConversations((prev) => prev.filter((item) => item.id !== id));
      if (activeIdRef.current === id) {
        loadSeqRef.current += 1;
        loadedConversationRef.current = null;
        activeIdRef.current = null;
        setActiveId(null);
        setMessages([]);
        setConversationLoading(false);
        setConversationLoadError(null);
        setResearchModeState(false);
        setStandaloneError(null);
        setTurnError(null);
        syncUrl(null);
      }
      toast.success("Conversation deleted");
      return true;
    } catch (error) {
      if (handleUnauthorized(error)) return false;
      toast.error("Couldn't delete conversation", {
        description: getErrorMessage(error),
      });
      return false;
    }
  }, []);

  const clearConversation = useCallback(async (): Promise<void> => {
    const id = activeIdRef.current;
    if (!id || streamingRef.current) return;
    try {
      const cleared = await conversationsApi.clear(id);
      if (activeIdRef.current !== id) return;
      setMessages([]);
      setResearchModeState(false);
      setTurnError(null);
      setStandaloneError(null);
      loadedConversationRef.current = id;
      upsertConversation(toSummary(cleared));
      toast.success("Conversation cleared");
    } catch (error) {
      if (handleUnauthorized(error)) return;
      toast.error("Couldn't clear conversation", {
        description: getErrorMessage(error),
      });
    }
  }, [upsertConversation]);

  const activeConversation = activeId
    ? conversations.find((item) => item.id === activeId)
    : undefined;
  const activeTitle = activeConversation?.title ?? "New chat";

  return {
    conversations,
    conversationsLoading,
    activeId,
    activeTitle,
    messages,
    conversationLoading,
    conversationLoadError,
    researchMode,
    draft,
    isStreaming,
    live,
    optimisticUser,
    turnError,
    standaloneError,
    setDraft,
    setResearchMode,
    sendMessage,
    regenerate,
    stop,
    retryStandalone,
    dismissStandaloneError,
    dismissTurnError,
    selectConversation,
    startNewChat,
    retryLoadConversation,
    renameConversation,
    deleteConversation,
    clearConversation,
  };
}

export type ChatController = ReturnType<typeof useChat>;
