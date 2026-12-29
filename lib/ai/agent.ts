import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  AIMessageChunk,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { createAgent, modelCallLimitMiddleware } from "langchain";
import type { Source, StreamPhase } from "@/types/chat";
import {
  ANALYZE_RESEARCH_TOOL_NAME,
  MODEL_CALL_LIMITS,
  RECURSION_LIMIT,
  WEB_SEARCH_TOOL_NAME,
} from "./constants";
import { AppError } from "./errors";
import { buildModelMessages, type HistoryTurn } from "./history";
import { createChatModel, getGeminiModelName } from "./model";
import { buildSystemPrompt } from "./prompts";
import { createAnalyzeResearchTool } from "./tools/analyze-research";
import { createRunState, listSources } from "./tools/run-state";
import { createWebSearchTool } from "./tools/web-search";

/** Events the agent run reports while it works. */
export type AgentEvent =
  | { type: "status"; phase: StreamPhase; label: string; queries?: string[] }
  | { type: "sources"; sources: Source[] }
  | { type: "notice"; message: string }
  | { type: "delta"; text: string };

export interface CreateResearchAgentOptions {
  researchMode: boolean;
  /** Override for tests; production uses ChatGoogleGenerativeAI. */
  model?: BaseChatModel;
  analysisModel?: BaseChatModel;
  /** Fixed date label for the system prompt (defaults to today, UTC). */
  today?: string;
}

export const STEP_LIMIT_MESSAGE =
  "I reached the step limit for this request before I could finish. Try asking a narrower question, or turn on Research mode and try again.";

export function formatToday(date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Build a fresh agent for a single chat turn.
 *
 * A new agent, tool set and run state are created per request so citation ids,
 * search budgets and captured sources are isolated to that turn.
 */
export function createResearchAgent(options: CreateResearchAgentOptions) {
  const { researchMode } = options;

  const chatModel =
    options.model ??
    createChatModel({
      temperature: researchMode ? 0.25 : 0.3,
      maxOutputTokens: 8192,
      maxRetries: 2,
    });

  const analysisModel =
    options.analysisModel ??
    options.model ??
    createChatModel({
      temperature: 0.1,
      maxOutputTokens: 2048,
      maxRetries: 1,
    });

  const state = createRunState(researchMode);

  const webSearchTool = createWebSearchTool({ state });
  const analyzeResearchTool = createAnalyzeResearchTool({
    state,
    getModel: () => analysisModel,
  });

  const agent = createAgent({
    model: chatModel,
    tools: [webSearchTool, analyzeResearchTool],
    systemPrompt: buildSystemPrompt({
      researchMode,
      today: options.today ?? formatToday(),
    }),
    middleware: [
      // Hard stop for runaway tool loops. The per-turn Tavily search budget is
      // enforced inside `createWebSearchTool`, which returns a structured
      // "search_limit_reached" result without calling Tavily so the model can
      // still write a final answer from the sources it already has. (A
      // tool-specific `toolCallLimitMiddleware` ends the graph after injecting
      // its blocked-call message, which would leave the turn with no answer.)
      modelCallLimitMiddleware({
        runLimit: researchMode
          ? MODEL_CALL_LIMITS.research
          : MODEL_CALL_LIMITS.normal,
        exitBehavior: "end",
      }),
    ],
  });

  return { agent, state, modelName: getGeminiModelName() };
}

export interface RunResearchAgentOptions {
  /** Conversation history ending with the current user message. */
  history: HistoryTurn[];
  researchMode: boolean;
  onEvent: (event: AgentEvent) => void | Promise<void>;
  signal?: AbortSignal;
  model?: BaseChatModel;
  analysisModel?: BaseChatModel;
  today?: string;
}

export interface RunResearchAgentResult {
  content: string;
  sources: Source[];
  searchCount: number;
  analysisCount: number;
}

/** Extract only visible text from a message (ignores tool calls and thinking blocks). */
export function extractText(message: BaseMessage): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  let text = "";
  for (const block of content) {
    if (typeof block === "string") {
      text += block;
      continue;
    }
    if (block && typeof block === "object") {
      const record = block as Record<string, unknown>;
      if (record.type === "text" && typeof record.text === "string") {
        text += record.text;
      }
    }
  }
  return text;
}

function truncateLabel(value: unknown, maxLength = 140): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength)}…` : clean;
}

interface UpdateShape {
  messages?: BaseMessage[];
}

/**
 * Execute one agent turn, streaming text deltas and progress events as they
 * happen. Returns the final answer and the deduplicated sources captured from
 * Tavily during this turn.
 */
export async function runResearchAgent({
  history,
  researchMode,
  onEvent,
  signal,
  model,
  analysisModel,
  today,
}: RunResearchAgentOptions): Promise<RunResearchAgentResult> {
  const { agent, state } = createResearchAgent({
    researchMode,
    model,
    analysisModel,
    today,
  });

  const messages = buildModelMessages(history);
  if (messages.length === 0) {
    throw new AppError("INVALID_REQUEST", "Message cannot be empty.");
  }

  let accumulatedText = "";
  let fallbackText = "";
  let limitHit = false;
  let emittedSourceCount = 0;
  let emittedNoticeCount = 0;
  let emittedSearchingStatus = false;
  let emittedWritingStatus = false;
  // Model turns that end in a tool call can include a short preamble; keep a
  // paragraph break between such text and the final answer.
  let needsSeparator = false;
  // "updates" chunks carry the node's full message list, and middleware nodes
  // re-emit every message. Track which messages were already handled so each
  // status/source/notice is emitted once.
  const seenMessageIds = new Set<string>();
  const localMessageIds = new WeakMap<BaseMessage, number>();
  let localMessageCounter = 0;
  const isFirstSighting = (message: BaseMessage): boolean => {
    if (message.id) {
      if (seenMessageIds.has(message.id)) return false;
      seenMessageIds.add(message.id);
      return true;
    }
    if (localMessageIds.has(message)) return false;
    localMessageCounter += 1;
    localMessageIds.set(message, localMessageCounter);
    return true;
  };

  const emitSources = async (): Promise<void> => {
    const current = listSources(state);
    if (current.length !== emittedSourceCount) {
      emittedSourceCount = current.length;
      await onEvent({ type: "sources", sources: current });
    }
  };

  const emitNotices = async (): Promise<void> => {
    while (emittedNoticeCount < state.notices.length) {
      const message = state.notices[emittedNoticeCount];
      emittedNoticeCount += 1;
      await onEvent({ type: "notice", message });
    }
  };

  // The stream typing is a large union across stream modes; we validate the
  // runtime shape ourselves below.
  const stream = (await agent.stream(
    { messages },
    {
      streamMode: ["messages", "updates"],
      recursionLimit: RECURSION_LIMIT,
      ...(signal ? { signal } : {}),
    },
  )) as AsyncIterable<unknown>;

  for await (const rawChunk of stream) {
    if (!Array.isArray(rawChunk) || rawChunk.length < 2) continue;
    const [mode, payload] = rawChunk as [unknown, unknown];

    if (mode === "messages") {
      const [messageChunk] = payload as [unknown];
      if (AIMessageChunk.isInstance(messageChunk)) {
        const text = extractText(messageChunk);
        if (text) {
          if (needsSeparator) {
            needsSeparator = false;
            if (!accumulatedText.endsWith("\n")) {
              accumulatedText += "\n\n";
              await onEvent({ type: "delta", text: "\n\n" });
            }
          }
          if (!emittedWritingStatus && text.trim().length > 0) {
            emittedWritingStatus = true;
            await onEvent({
              type: "status",
              phase: "writing",
              label: researchMode ? "Writing research report" : "Writing answer",
            });
          }
          accumulatedText += text;
          await onEvent({ type: "delta", text });
        }
      }
      continue;
    }

    if (mode === "updates" && payload && typeof payload === "object") {
      const update = payload as Record<string, UpdateShape | undefined>;

      for (const nodeUpdate of Object.values(update)) {
        const newMessages = nodeUpdate?.messages;
        if (!Array.isArray(newMessages)) continue;

        for (const message of newMessages) {
          if (!isFirstSighting(message)) continue;

          if (AIMessage.isInstance(message)) {
            const toolCalls = message.tool_calls ?? [];
            if (toolCalls.length === 0) {
              const text = extractText(message);
              if (text.trim().startsWith("Model call limits exceeded")) {
                limitHit = true;
              } else if (text.trim().length > 0) {
                fallbackText = text;
              }
              continue;
            }

            if (
              extractText(message).trim().length > 0 &&
              accumulatedText.trim().length > 0 &&
              !accumulatedText.endsWith("\n")
            ) {
              needsSeparator = true;
            }

            const searchQueries = toolCalls
              .filter((call) => call.name === WEB_SEARCH_TOOL_NAME)
              .map((call) => truncateLabel(call.args?.query))
              .filter(Boolean);

            const analysisFocus = toolCalls
              .filter((call) => call.name === ANALYZE_RESEARCH_TOOL_NAME)
              .map((call) => truncateLabel(call.args?.focus, 120))
              .filter(Boolean);

            if (searchQueries.length > 0) {
              const budgetSpent = state.searchCount >= state.searchLimit;
              if (budgetSpent) {
                await onEvent({
                  type: "status",
                  phase: "searching",
                  label: "Search limit reached — finishing up",
                });
              } else if (emittedSearchingStatus) {
                await onEvent({
                  type: "status",
                  phase: "searching",
                  label:
                    searchQueries.length > 1
                      ? `Searching the web again (${searchQueries.length} queries)`
                      : "Searching the web again",
                  queries: searchQueries,
                });
              } else {
                emittedSearchingStatus = true;
                await onEvent({
                  type: "status",
                  phase: "searching",
                  label:
                    searchQueries.length > 1
                      ? `Searching the web (${searchQueries.length} queries)`
                      : "Searching the web",
                  queries: searchQueries,
                });
              }
            }

            if (analysisFocus.length > 0) {
              await onEvent({
                type: "status",
                phase: "analyzing",
                label: "Analyzing collected sources",
                queries: analysisFocus,
              });
            }
          } else if (ToolMessage.isInstance(message)) {
            await emitSources();
            await emitNotices();

            const toolName =
              message.name ?? "";
            const sourceCount = state.sources.size;
            if (
              sourceCount > 0 &&
              (toolName === WEB_SEARCH_TOOL_NAME ||
                toolName === ANALYZE_RESEARCH_TOOL_NAME)
            ) {
              await onEvent({
                type: "status",
                phase: "reviewing",
                label: `Reviewing ${sourceCount} source${sourceCount === 1 ? "" : "s"}`,
              });
            }
          }
        }
      }
    }
  }

  await emitSources();
  await emitNotices();

  let content: string;
  if (limitHit) {
    content = STEP_LIMIT_MESSAGE;
  } else if (accumulatedText.trim().length > 0) {
    content = accumulatedText;
  } else if (fallbackText.trim().length > 0) {
    content = fallbackText;
  } else {
    throw new AppError(
      "EMPTY_RESPONSE",
      "The model returned an empty response. Try rephrasing your question.",
      { retryable: true },
    );
  }

  return {
    content: content.trim(),
    sources: listSources(state),
    searchCount: state.searchCount,
    analysisCount: state.analysisCount,
  };
}

/** Build history turns from stored conversation messages (server-side). */
export function toHistoryTurns(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): HistoryTurn[] {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
  }));
}
