/**
 * Offline verification for the Argus agent pipeline.
 *
 * Runs the real LangChain agent (createAgent, middleware, web_search wrapper,
 * analyze_research tool, SSE parser, error mapping) against a scripted chat
 * model and a stubbed Tavily client. No API keys or network access are needed.
 *
 *   npm run verify:agent
 */
import { TavilySearch } from "@langchain/tavily";
import type {
  BaseLanguageModelCallOptions,
  BaseLanguageModelInput,
} from "@langchain/core/language_models/base";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  AIMessageChunk,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import {
  RunnableLambda,
  type Runnable,
} from "@langchain/core/runnables";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";

import {
  STEP_LIMIT_MESSAGE,
  extractText,
  runResearchAgent,
  type AgentEvent,
} from "../lib/ai/agent";
import { AppError, missingEnvError, toUserFacingError } from "../lib/ai/errors";
import { buildModelMessages } from "../lib/ai/history";
import { createSseParser } from "../lib/client/sse";
import { groupConversationsByDate, formatClockTime } from "../lib/client/format";
import { generateConversationTitle } from "../lib/db/conversations";
import { canonicalUrlKey, createWebSearchTool } from "../lib/ai/tools/web-search";
import { createRunState } from "../lib/ai/tools/run-state";
import { describeValidationError, chatRequestSchema, renameConversationSchema } from "../lib/api/schemas";
import type { ChatStreamEvent, Source } from "../types/chat";

const FIXED_TODAY = "Wednesday, December 23, 2026";

/* -------------------------------------------------------------------------- */
/* Tiny test harness                                                          */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${message}`);
    console.error(`  \u2717 ${name}\n      ${message}`);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

/* -------------------------------------------------------------------------- */
/* Scripted chat model                                                        */
/* -------------------------------------------------------------------------- */

interface ScriptedToolCall {
  name: string;
  args: Record<string, unknown>;
  id?: string;
}

interface ScriptStep {
  label?: string;
  text?: string;
  chunks?: string[];
  preamble?: string;
  toolCalls?: ScriptedToolCall[];
  structured?: unknown;
  error?: Error;
  delayMs?: number;
  onCall?: (messages: BaseMessage[]) => void;
}

class Script {
  private readonly steps: ScriptStep[] = [];
  private counter = 0;

  queue(step: ScriptStep): this {
    this.steps.push(step);
    return this;
  }

  tool(step: Omit<ScriptStep, "toolCalls"> & { calls: ScriptedToolCall[] }): this {
    return this.queue({ ...step, toolCalls: step.calls });
  }

  text(text: string, extra: Partial<ScriptStep> = {}): this {
    return this.queue({ ...extra, text });
  }

  analysis(structured: unknown, extra: Partial<ScriptStep> = {}): this {
    return this.queue({ ...extra, structured });
  }

  next(mode: string, messages: BaseMessage[]): ScriptStep & { seq: number } {
    const step = this.steps.shift();
    if (!step) throw new Error(`Script exhausted before ${mode} call`);
    this.counter += 1;
    step.onCall?.(messages);
    return { ...step, seq: this.counter };
  }

  get remaining(): number {
    return this.steps.length;
  }
}

class ScriptedChatModel extends BaseChatModel<BaseLanguageModelCallOptions> {
  private readonly script: Script;

  constructor(script: Script) {
    super({});
    this.script = script;
  }

  _llmType(): string {
    return "scripted";
  }

  override bindTools(
    _tools: unknown,
    _kwargs?: unknown,
  ): Runnable<BaseLanguageModelInput, never> {
    // Tool schemas are accepted and ignored: the script decides what to call.
    return this as unknown as Runnable<BaseLanguageModelInput, never>;
  }

  override withStructuredOutput(
    _params: unknown,
    _config?: unknown,
  ): Runnable<BaseLanguageModelInput, never> {
    const script = this.script;
    return new RunnableLambda({
      func: async (input: unknown) => {
        const messages = Array.isArray(input) ? (input as BaseMessage[]) : [];
        const step = script.next("structured", messages);
        if (step.error) throw step.error;
        if (step.structured === undefined) {
          throw new Error("Script step for structured output is missing `structured`");
        }
        return step.structured as never;
      },
    }) as unknown as Runnable<BaseLanguageModelInput, never>;
  }

  private buildToolCalls(step: ScriptStep, seq: number) {
    return (step.toolCalls ?? []).map((call, index) => ({
      id: call.id ?? `call_${seq}_${index}`,
      name: call.name,
      args: call.args,
      type: "tool_call" as const,
    }));
  }

  async _generate(
    messages: BaseMessage[],
    _options?: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun,
  ): Promise<ChatResult> {
    const step = this.script.next("generate", messages);
    if (step.error) throw step.error;
    return {
      generations: [
        {
          text: step.text ?? "",
          message: new AIMessage({
            content: step.text ?? "",
            tool_calls: this.buildToolCalls(step, step.seq),
          }),
        },
      ],
    };
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    const step = this.script.next("stream", messages);
    if (step.error) throw step.error;

    const delay = step.delayMs ?? 0;
    const pause = async () => {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    };

    if (step.toolCalls && step.toolCalls.length > 0) {
      const calls = this.buildToolCalls(step, step.seq);
      for (const [index, call] of calls.entries()) {
        await pause();
        if (options.signal?.aborted) break;
        const content = index === 0 ? step.preamble ?? "" : "";
        const chunk = new ChatGenerationChunk({
          message: new AIMessageChunk({
            content,
            tool_call_chunks: [
              {
                type: "tool_call_chunk",
                id: call.id,
                name: call.name,
                args: JSON.stringify(call.args ?? {}),
                index,
              },
            ],
          }),
          text: content,
        });
        yield chunk;
        if (content) await runManager?.handleLLMNewToken(content);
      }
      return;
    }

    const pieces = step.chunks ?? (step.text ? step.text.match(/\S+\s*/g) ?? [step.text] : []);
    if (pieces.length === 0) {
      // Real providers still emit a (possibly empty) final chunk for an empty answer.
      yield new ChatGenerationChunk({
        message: new AIMessageChunk({ content: "" }),
        text: "",
      });
      return;
    }
    for (const piece of pieces) {
      await pause();
      if (options.signal?.aborted) break;
      const chunk = new ChatGenerationChunk({
        message: new AIMessageChunk({ content: piece }),
        text: piece,
      });
      yield chunk;
      await runManager?.handleLLMNewToken(piece);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Tavily stub (patched onto the real client used by the tool wrapper)        */
/* -------------------------------------------------------------------------- */

interface TavilyCall {
  query?: string;
  topic?: string;
  timeRange?: string;
  maxResults?: number;
  searchDepth?: string;
}

let tavilyCalls: TavilyCall[] = [];
let tavilyHandler: (call: TavilyCall) => unknown = () => ({ results: [] });
const originalTavilyInvoke = TavilySearch.prototype.invoke;

function installTavilyStub(): void {
  TavilySearch.prototype.invoke = async function patchedInvoke(
    this: unknown,
    input: unknown,
    ..._rest: unknown[]
  ) {
    const record = (input ?? {}) as Record<string, unknown>;
    const self = this as {
      maxResults?: number;
      searchDepth?: string;
      topic?: string;
      timeRange?: string;
    };
    const call: TavilyCall = {
      query: typeof record.query === "string" ? record.query : undefined,
      topic: typeof record.topic === "string" ? record.topic : undefined,
      timeRange: typeof record.timeRange === "string" ? record.timeRange : undefined,
      maxResults: self.maxResults,
      searchDepth: self.searchDepth,
    };
    tavilyCalls.push(call);
    return await tavilyHandler(call);
  } as unknown as typeof originalTavilyInvoke;
}

function resetTavily(): void {
  tavilyCalls = [];
  tavilyHandler = () => ({ results: [] });
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

interface RunOutput {
  events: AgentEvent[];
  result: Awaited<ReturnType<typeof runResearchAgent>> | null;
  error: unknown;
}

async function runAgent(options: {
  script: Script;
  researchMode?: boolean;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
}): Promise<RunOutput> {
  const events: AgentEvent[] = [];
  const model = new ScriptedChatModel(options.script);
  try {
    const result = await runResearchAgent({
      history: options.history ?? [{ role: "user", content: "Test question" }],
      researchMode: options.researchMode ?? false,
      model,
      today: FIXED_TODAY,
      ...(options.signal ? { signal: options.signal } : {}),
      onEvent: (event) => {
        events.push(event);
        options.onEvent?.(event);
      },
    });
    return { events, result, error: null };
  } catch (error) {
    return { events, result: null, error };
  }
}

function deltaText(events: AgentEvent[]): string {
  return events
    .filter((event): event is Extract<AgentEvent, { type: "delta" }> => event.type === "delta")
    .map((event) => event.text)
    .join("");
}

function lastSourcesEvent(events: AgentEvent[]): Source[] {
  const sourceEvents = events.filter(
    (event): event is Extract<AgentEvent, { type: "sources" }> => event.type === "sources",
  );
  return sourceEvents.at(-1)?.sources ?? [];
}

function lastToolMessageByName(messages: BaseMessage[], name: string): ToolMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (ToolMessage.isInstance(message) && message.name === name) return message;
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Tests                                                                      */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  // Never let this script reach a real provider or database.
  delete process.env.GOOGLE_API_KEY;
  process.env.TAVILY_API_KEY = "tvly-offline-test-key";
  installTavilyStub();

  try {
    section("Agent: direct answer without tools");

    await test("answers stable knowledge directly without calling web_search", async () => {
      resetTavily();
      const answer = "Recursion is when a function calls itself to solve a smaller instance of the same problem.";
      const script = new Script().text(answer);
      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected a result");
      assertEqual(result.content, answer, "content");
      assertEqual(result.sources.length, 0, "source count");
      assertEqual(result.searchCount, 0, "search count");
      assertEqual(tavilyCalls.length, 0, "tavily calls");
      assertEqual(deltaText(events), answer, "streamed deltas");
      assert(
        events.some((event) => event.type === "status" && event.phase === "writing"),
        "expected a writing status event",
      );
      assertEqual(script.remaining, 0, "script fully consumed");
    });

    await test("uses the provided history and system prompt", async () => {
      let systemText = "";
      let userText = "";
      const script = new Script().queue({
        text: "Follow-up answer.",
        onCall: (messages) => {
          systemText = messages[0] ? extractText(messages[0]) : "";
          userText = messages.map((message) => extractText(message)).join("\n");
        },
      });
      const { result, error } = await runAgent({
        script,
        history: [
          { role: "user", content: "Earlier question" },
          { role: "assistant", content: "Earlier answer" },
          { role: "user", content: "Follow-up question" },
        ],
      });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected a result");
      assertEqual(result.content, "Follow-up answer.", "content");
      assert(systemText.includes("You are Argus"), "system prompt first");
      assert(userText.includes("Earlier question") && userText.includes("Follow-up question"), "history included");
      assertEqual(script.remaining, 0, "script fully consumed");
    });

    section("Agent: web search flow (normal mode)");

    await test("searches, deduplicates canonical URLs, streams status + sources + answer", async () => {
      resetTavily();
      tavilyCalls = [];
      tavilyHandler = (call) => {
        if (call.query === "latest AI agents news") {
          return {
            results: [
              {
                title: "AI agents roundup",
                url: "https://www.example.com/ai-agents/",
                content: "A detailed look at recent AI agent releases and research.",
                score: 0.93,
                published_date: "2026-12-20",
              },
              {
                title: "Duplicate canonical URL",
                url: "https://example.com/ai-agents",
                content: "The same page with a different URL form.",
                score: 0.8,
              },
              {
                title: "Second source",
                url: "https://news.site.org/story",
                content: "Independent coverage of agent frameworks.",
                score: 0.71,
              },
            ],
          };
        }
        return {
          results: [
            {
              title: "Second source (dup)",
              url: "https://news.site.org/story",
              content: "Independent coverage of agent frameworks.",
              score: 0.69,
            },
            {
              title: "Release notes",
              url: "https://docs.vendor.io/releases",
              content: "Version 3 adds planning and memory features.",
              score: 0.65,
            },
            {
              title: "Unsafe URL should be ignored",
              url: "javascript:alert(1)",
              content: "ignored",
            },
          ],
        };
      };

      const finalText =
        "Agents improved quickly this year [S1]. Independent coverage highlights frameworks [S2], and release notes add planning features [S3].";
      const script = new Script()
        .tool({
          label: "first search",
          preamble: "Checking the latest sources.",
          calls: [
            {
              name: "web_search",
              args: { query: "latest AI agents news", topic: "news", timeRange: "week" },
            },
          ],
        })
        .tool({
          label: "second search",
          calls: [{ name: "web_search", args: { query: "AI agents releases" } }],
        })
        .text(finalText);

      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");

      assertEqual(tavilyCalls.length, 2, "tavily calls");
      assertEqual(tavilyCalls[0]?.query, "latest AI agents news", "query 1");
      assertEqual(tavilyCalls[0]?.topic, "news", "topic passthrough");
      assertEqual(tavilyCalls[0]?.timeRange, "week", "timeRange passthrough");
      assertEqual(tavilyCalls[0]?.maxResults, 4, "normal maxResults");
      assertEqual(tavilyCalls[0]?.searchDepth, "basic", "normal searchDepth");
      assertEqual(tavilyCalls[1]?.topic, undefined, "topic omitted when not requested");
      assertEqual(tavilyCalls[1]?.timeRange, undefined, "timeRange omitted");

      assertEqual(result.searchCount, 2, "searchCount");
      assertEqual(result.sources.length, 3, "deduplicated source count");
      assertEqual(result.sources[0]?.id, "S1", "source 1 id");
      assertEqual(result.sources[1]?.id, "S2", "source 2 id");
      assertEqual(result.sources[2]?.id, "S3", "source 3 id");
      assertEqual(result.sources[0]?.url, "https://www.example.com/ai-agents/", "canonical-first url kept");
      assertEqual(result.sources[1]?.domain, "news.site.org", "domain");
      assertEqual(result.sources[2]?.url, "https://docs.vendor.io/releases", "third source url");

      const expectedContent = `Checking the latest sources.\n\n${finalText}`;
      assertEqual(result.content, expectedContent, "content includes preamble with separator");
      assertEqual(deltaText(events), expectedContent, "delta stream equals final content");
      assertEqual(lastSourcesEvent(events).length, 3, "sources events streamed incrementally");

      const statuses = events.filter(
        (event): event is Extract<AgentEvent, { type: "status" }> => event.type === "status",
      );
      assert(
        statuses.some((status) => status.phase === "searching" && status.label === "Searching the web" && status.queries?.[0] === "latest AI agents news"),
        "first searching status with query",
      );
      assert(
        statuses.some((status) => status.phase === "searching" && status.label === "Searching the web again"),
        "second searching status",
      );
      assert(
        statuses.some((status) => status.phase === "reviewing" && status.label === "Reviewing 2 sources"),
        "reviewing status after first search",
      );
      assert(
        statuses.some((status) => status.phase === "writing"),
        "writing status",
      );
      assertEqual(script.remaining, 0, "script consumed");
    });

    await test("enforces the normal-mode search budget and tells the user", async () => {
      resetTavily();
      tavilyHandler = (call) => ({
        results: [
          {
            title: `Result for ${call.query}`,
            url: `https://example.org/${encodeURIComponent(call.query ?? "x")}`,
            content: "Excerpt text.",
          },
        ],
      });

      let blockedToolMessage: ToolMessage | undefined;
      const script = new Script()
        .tool({ calls: [{ name: "web_search", args: { query: "query one" } }] })
        .tool({ calls: [{ name: "web_search", args: { query: "query two" } }] })
        .tool({ calls: [{ name: "web_search", args: { query: "query three" } }] })
        .text("Final answer after budget.", {
          onCall: (messages) => {
            blockedToolMessage = lastToolMessageByName(messages, "web_search");
          },
        });

      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");
      assertEqual(tavilyCalls.length, 2, "Tavily called only twice");
      assertEqual(result.searchCount, 2, "searchCount");
      assertEqual(result.content, "Final answer after budget.", "final answer");
      assert(blockedToolMessage !== undefined, "third call returned a tool message");
      const blockedPayload = JSON.parse(blockedToolMessage.content.toString()) as {
        error?: string;
        message?: string;
      };
      assertEqual(blockedPayload.error, "search_limit_reached", "tool-level budget guard");
      assert(blockedPayload.message?.includes("Stop searching") === true, "model told to stop searching");
      assert(
        events.some(
          (event) =>
            event.type === "status" &&
            event.phase === "searching" &&
            event.label.includes("Search limit reached"),
        ),
        "search-limit status emitted",
      );
      // Each update may repeat earlier messages; statuses must still be emitted once.
      const searchingWithQuery = events.filter(
        (event) =>
          event.type === "status" &&
          event.phase === "searching" &&
          event.queries?.[0] === "query one",
      );
      assertEqual(searchingWithQuery.length, 1, "one searching status for the first query");
    });

    section("Agent: research mode + analysis tool");

    await test("runs multiple searches, validates analysis citations, uses research Tavily settings", async () => {
      resetTavily();
      tavilyHandler = (call) => {
        if (call.query === "langchain vs llamaindex 2026") {
          return {
            results: [
              {
                title: "LangChain overview",
                url: "https://docs.langchain.com/overview",
                content: "LangChain is a broad framework for building LLM applications and agents.",
                score: 0.9,
              },
              {
                title: "Framework comparison",
                url: "https://blog.compare.dev/frameworks",
                content: "LlamaIndex focuses on data indexing while LangChain focuses on orchestration.",
                score: 0.85,
              },
            ],
          };
        }
        return {
          results: [
            {
              title: "LlamaIndex docs",
              url: "https://docs.llamaindex.ai/",
              content: "LlamaIndex specialises in retrieval and data frameworks.",
              score: 0.88,
            },
          ],
        };
      };

      const analysisPayload = {
        overview: "LangChain is broader while LlamaIndex focuses on retrieval.",
        key_findings: [
          { statement: "LangChain is a broad orchestration framework.", source_ids: ["S1", "S99"] },
          { statement: "Unsupported claim with fake citation.", source_ids: ["S99"] },
        ],
        points_of_agreement: [
          { statement: "Both are used to build LLM applications.", source_ids: ["S1", "S2"] },
          { statement: "Only one source backs this agreement.", source_ids: ["S1"] },
        ],
        differences: [
          {
            topic: "Scope",
            description: "LangChain focuses on orchestration; LlamaIndex on data.",
            source_ids: ["S1", "S2"],
          },
        ],
        information_gaps: ["Pricing details were not in the excerpts."],
      };

      let analysisToolOutput: Record<string, unknown> | null = null;
      let analysisMessages: BaseMessage[] = [];
      const finalText =
        "## Executive Summary\nLangChain is broader [S1], while LlamaIndex focuses on retrieval [S3].\n\n## Findings\n- Both support LLM apps [S2].\n\n## Analysis\nInference: choose by scope.\n\n## References\n1. [LangChain overview](https://docs.langchain.com/overview)";

      const script = new Script()
        .tool({ calls: [{ name: "web_search", args: { query: "langchain vs llamaindex 2026" } }] })
        .tool({ calls: [{ name: "web_search", args: { query: "llamaindex docs" } }] })
        .tool({ calls: [{ name: "analyze_research", args: { focus: "Compare LangChain and LlamaIndex" } }] })
        // Consumed by the structured-output call made inside analyze_research.
        .analysis(analysisPayload, {
          onCall: (messages) => {
            analysisMessages = messages;
          },
        })
        .text(finalText, {
          onCall: (messages) => {
            const toolMessage = lastToolMessageByName(messages, "analyze_research");
            if (toolMessage) {
              analysisToolOutput = JSON.parse(toolMessage.content.toString()) as Record<string, unknown>;
            }
          },
        });

      const { result, events, error } = await runAgent({ script, researchMode: true });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");

      assertEqual(result.searchCount, 2, "searchCount");
      assertEqual(result.analysisCount, 1, "analysisCount");
      assertEqual(result.sources.length, 3, "source count");
      assertEqual(result.content, finalText, "report content");
      assertEqual(tavilyCalls[0]?.maxResults, 6, "research maxResults");
      assertEqual(tavilyCalls[0]?.searchDepth, "advanced", "research searchDepth");

      // System prompt switched to research instructions.
      assert(
        analysisMessages[0]?.content.toString().includes("evidence analyst") === true,
        "analysis system prompt used",
      );
      assert(
        analysisMessages[1]?.content.toString().includes("[S1] LangChain overview") === true,
        "analysis prompt includes labelled excerpts",
      );

      assert(analysisToolOutput !== null, "analysis tool output captured");
      const output = analysisToolOutput as Record<string, unknown>;
      assertEqual(output.sources_analyzed, 3, "sources_analyzed");
      const findings = output.key_findings as Array<{ statement: string; source_ids: string[] }>;
      assertEqual(findings.length, 1, "invalid claims filtered out");
      assertEqual(JSON.stringify(findings[0]?.source_ids), JSON.stringify(["S1"]), "invalid source id S99 removed");
      const agreements = output.points_of_agreement as Array<{ source_ids: string[] }>;
      assertEqual(agreements.length, 1, "agreements need two real sources");
      assertEqual(JSON.stringify(agreements[0]?.source_ids), JSON.stringify(["S1", "S2"]), "agreement ids");
      const differences = output.differences as Array<{ source_ids: string[] }>;
      assertEqual(differences.length, 1, "differences kept");
      assertEqual(output.unsupported_items_removed, 2, "removed item count");

      const phases = events
        .filter((event): event is Extract<AgentEvent, { type: "status" }> => event.type === "status")
        .map((event) => event.phase);
      assert(phases.includes("analyzing"), "analyzing status emitted");
      assert(phases.includes("writing"), "writing status emitted");
    });

    await test("analyze_research without sources returns a helpful tool error", async () => {
      resetTavily();
      let toolOutput = "";
      const script = new Script()
        .tool({ calls: [{ name: "analyze_research", args: { focus: "Anything" } }] })
        .text("I need to search first.", {
          onCall: (messages) => {
            const message = lastToolMessageByName(messages, "analyze_research");
            toolOutput = message?.content.toString() ?? "";
          },
        });
      const { result, error } = await runAgent({ script, researchMode: true });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");
      assert(toolOutput.includes("no_sources"), "tool explains it needs sources first");
      assertEqual(result.analysisCount, 0, "analysis not counted");
    });

    section("Agent: failure handling");

    await test("invalid Tavily key becomes a calm notice and the agent continues", async () => {
      resetTavily();
      tavilyHandler = () => ({ error: "Error 401: Unauthorized: missing or invalid API key." });

      let toolOutput = "";
      const script = new Script()
        .tool({ calls: [{ name: "web_search", args: { query: "current news" } }] })
        .text("Web search is unavailable, so here is a general answer.", {
          onCall: (messages) => {
            const message = lastToolMessageByName(messages, "web_search");
            toolOutput = message?.content.toString() ?? "";
          },
        });

      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");
      assert(toolOutput.includes("search_failed"), "structured failure sent to model");
      assert(toolOutput.includes("Do not call web_search again"), "model told not to retry");
      assertEqual(result.sources.length, 0, "failed search is not a source");
      const notices = events.filter(
        (event): event is Extract<AgentEvent, { type: "notice" }> => event.type === "notice",
      );
      assert(notices.length === 1, "exactly one notice");
      assert(notices[0]?.message.includes("Tavily API key was rejected") === true, "auth notice");
    });

    await test("thrown network error from Tavily becomes a notice, not a crash", async () => {
      resetTavily();
      tavilyHandler = () => {
        throw new Error("socket hang up");
      };
      const script = new Script()
        .tool({ calls: [{ name: "web_search", args: { query: "anything" } }] })
        .text("Answer without web results.");
      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");
      const notices = events.filter(
        (event): event is Extract<AgentEvent, { type: "notice" }> => event.type === "notice",
      );
      assert(notices.some((notice) => notice.message.includes("network or provider error")), "network notice");
      assertEqual(result.sources.length, 0, "no sources");
    });

    await test("missing TAVILY_API_KEY is reported without throwing", async () => {
      resetTavily();
      const saved = process.env.TAVILY_API_KEY;
      delete process.env.TAVILY_API_KEY;
      try {
        let toolOutput = "";
        const script = new Script()
          .tool({ calls: [{ name: "web_search", args: { query: "recent updates" } }] })
          .text("Search is not configured.", {
            onCall: (messages) => {
              toolOutput = lastToolMessageByName(messages, "web_search")?.content.toString() ?? "";
            },
          });
        const { result, events, error } = await runAgent({ script });
        assert(error === null, `unexpected error: ${String(error)}`);
        assert(result !== null, "expected result");
        assert(toolOutput.includes("search_unavailable"), "unavailable error returned");
        assertEqual(tavilyCalls.length, 0, "Tavily never invoked");
        const notices = events.filter(
          (event): event is Extract<AgentEvent, { type: "notice" }> => event.type === "notice",
        );
        assert(notices.some((notice) => notice.message.includes("TAVILY_API_KEY is missing")), "config notice");
      } finally {
        process.env.TAVILY_API_KEY = saved;
      }
    });

    await test("runaway tool loop is cut off by the model call limit", async () => {
      resetTavily();
      tavilyHandler = (call) => ({
        results: [
          { title: "Loop result", url: `https://example.net/${encodeURIComponent(call.query ?? "q")}`, content: "x" },
        ],
      });
      const script = new Script();
      for (let index = 1; index <= 6; index += 1) {
        script.tool({ calls: [{ name: "web_search", args: { query: `loop query ${index}` } }] });
      }
      const { result, events, error } = await runAgent({ script });
      assert(error === null, `unexpected error: ${String(error)}`);
      assert(result !== null, "expected result");
      assertEqual(result.content, STEP_LIMIT_MESSAGE, "friendly step-limit message");
      assertEqual(tavilyCalls.length, 2, "search budget still enforced");
      assertEqual(script.remaining, 1, "sixth model call never made");
      assert(
        !deltaText(events).includes("Model call limits exceeded"),
        "raw middleware message never streamed to the user",
      );
    });

    await test("empty model output raises a friendly EMPTY_RESPONSE error", async () => {
      resetTavily();
      const script = new Script().queue({ text: "" });
      const { result, error } = await runAgent({ script });
      assert(result === null, "no result expected");
      assert(error instanceof AppError, "expected AppError");
      assertEqual(error.code, "EMPTY_RESPONSE", "error code");
    });

    await test("aborting the signal stops the run and surfaces an abort error", async () => {
      resetTavily();
      const controller = new AbortController();
      let firstDelta = false;
      const answer = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ");
      const script = new Script().queue({ text: answer, delayMs: 8 });
      const { error, events } = await runAgent({
        script,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === "delta" && !firstDelta) {
            firstDelta = true;
            controller.abort();
          }
        },
      });
      assert(firstDelta, "streaming started before abort");
      // The middleware util wraps the signal; whatever the abort error's shape,
      // the run must not report success after cancellation.
      const aborted =
        error !== null &&
        toUserFacingError(error).code === "ABORTED";
      assert(aborted, `expected ABORTED mapping, got ${String(error)}`);
      assert(deltaText(events).length < answer.length, "stopped before full answer");
    });

    section("Agent: tool module units");

    await test("web_search tool enforces its own guard when invoked directly", async () => {
      resetTavily();
      tavilyHandler = () => ({
        results: [{ title: "T", url: "https://example.com/page", content: "Hello world." }],
      });
      const state = createRunState(false);
      const searchTool = createWebSearchTool({ state, apiKey: "tvly-test" });
      const first = JSON.parse(
        (await searchTool.invoke({ query: "first query" })) as string,
      ) as { result_count: number; results: Array<{ id: string }> };
      assertEqual(first.result_count, 1, "first result count");
      assertEqual(first.results[0]?.id, "S1", "first id");

      const duplicate = JSON.parse(
        (await searchTool.invoke({ query: "second query" })) as string,
      ) as { results: Array<{ id: string }> };
      assertEqual(duplicate.results[0]?.id, "S1", "duplicate URL reuses citation id");
      assertEqual(state.sources.size, 1, "source map deduplicated");

      await searchTool.invoke({ query: "third query" });
      const blocked = JSON.parse(
        (await searchTool.invoke({ query: "fourth query" })) as string,
      ) as { error?: string };
      assertEqual(blocked.error, "search_limit_reached", "tool-level budget guard");
      assertEqual(tavilyCalls.length, 2, "Tavily calls capped");
    });

    await test("canonicalUrlKey normalises www, trailing slash, hash and case", () => {
      const a = canonicalUrlKey("https://www.Example.com/path/");
      const b = canonicalUrlKey("https://example.com/path");
      const c = canonicalUrlKey("https://example.com/path?x=1");
      assertEqual(a, b, "trailing slash + host normalisation");
      assert(a !== c, "query string is significant");
      assertEqual(canonicalUrlKey("not a url"), "not a url", "invalid url passthrough");
    });

    section("Error mapping (never leaks secrets or stack traces)");

    await test("bad Gemini API key maps to AUTH_ERROR with a safe message", () => {
      const error = Object.assign(new Error("[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent: [400 Bad Request] API key not valid. Please pass a valid API key. [reason: \"API_KEY_INVALID\"]"), { status: 400 });
      const mapped = toUserFacingError(error);
      assertEqual(mapped.code, "AUTH_ERROR", "code");
      assert(mapped.message.includes("GOOGLE_API_KEY"), "mentions env var");
      assert(!mapped.message.includes("AIza"), "no key material");
      assert(!mapped.message.includes("https://"), "no provider URL");
    });

    await test("quota, rate limit, network, refusal and unknown errors map cleanly", () => {
      const quota = Object.assign(new Error("You exceeded your current quota, please check your plan and billing details."), { status: 429 });
      assertEqual(toUserFacingError(quota).code, "QUOTA_EXCEEDED", "quota");

      const rate = Object.assign(new Error("[429 Too Many Requests] Resource has been exhausted (e.g. check quota)."), { status: 429 });
      assertEqual(toUserFacingError(rate).code, "RATE_LIMITED", "rate limited");

      const network = new TypeError("fetch failed");
      assertEqual(toUserFacingError(network).code, "NETWORK_ERROR", "network");

      const timeout = Object.assign(new Error("Connection timed out"), { code: "ETIMEDOUT" });
      assertEqual(toUserFacingError(timeout).code, "NETWORK_ERROR", "timeout");

      const refusal = Object.assign(new Error("Response blocked due to PROHIBITED_CONTENT"), { name: "ModelRefusalError" });
      assertEqual(toUserFacingError(refusal).code, "PROVIDER_ERROR", "refusal");

      const unknown = new Error("SQLITE_ERROR: no such table: Message at /Users/secret/path");
      const mappedUnknown = toUserFacingError(unknown);
      assertEqual(mappedUnknown.code, "INTERNAL_ERROR", "unknown code");
      assert(!mappedUnknown.message.includes("SQLITE"), "no internal details leaked");
      assert(!mappedUnknown.message.includes("/Users"), "no paths leaked");
    });

    await test("missing env helpers produce CONFIG_ERROR messages", () => {
      const google = missingEnvError("GOOGLE_API_KEY");
      assertEqual(google.code, "CONFIG_ERROR", "google code");
      assert(google.userMessage.includes("GOOGLE_API_KEY"), "google hint");
      const tavily = missingEnvError("TAVILY_API_KEY");
      assert(tavily.userMessage.includes("TAVILY_API_KEY"), "tavily hint");
    });

    section("History, SSE parser, validation and formatting helpers");

    await test("buildModelMessages trims, merges consecutive roles and drops leading assistant turns", () => {
      const messages = buildModelMessages([
        { role: "assistant", content: "orphan" },
        { role: "user", content: "first" },
        { role: "user", content: "second" },
        { role: "assistant", content: "answer" },
      ]);
      assertEqual(messages.length, 2, "merged length");
      assertEqual(messages[0]?.content, "first\n\nsecond", "users merged");
      assertEqual(messages[1]?.content, "answer", "assistant kept");
      assertEqual(messages[0]?._getType(), "human", "role type");

      const long = buildModelMessages([
        { role: "user", content: "q" },
        { role: "assistant", content: "a".repeat(9000) },
      ]);
      assert(String(long[1]?.content).includes("[Earlier response truncated]"), "long assistant reply truncated");

      const many = Array.from({ length: 40 }, (_, index) => ({
        role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `turn ${index}`,
      }));
      const trimmed = buildModelMessages(many);
      assert(trimmed.length <= 16, "history window bounded");
    });

    await test("SSE parser handles split chunks, CRLF, malformed frames and trailing frames", () => {
      const events: ChatStreamEvent[] = [];
      const parser = createSseParser((event) => events.push(event));
      parser.push('data: {"type":"status","phase":"thinking","label":"Thin');
      parser.push('king"}\r\n\r\ndata: not-json\n\n');
      parser.push('data: {"type":"delta","text":"Hel');
      parser.push('lo"}\n\ndata: {"type":"done","message":{"id":1},"conversationTitle":"T"}');
      parser.flush();
      assertEqual(events.length, 3, "parsed event count");
      assertEqual(events[0]?.type, "status", "first event type");
      assertEqual(events[1]?.type === "delta" ? events[1].text : "", "Hello", "delta reassembled");
      assertEqual(events[2]?.type, "done", "trailing frame flushed");
    });

    await test("chat request schema rejects unknown fields, empty/oversized input and bad ids", () => {
      const ok = chatRequestSchema.safeParse({ message: "hello", researchMode: true });
      assert(ok.success, "valid request accepted");

      const withSources = chatRequestSchema.safeParse({
        message: "hello",
        researchMode: false,
        sources: [{ id: "S1", url: "https://evil.example" }],
      });
      assert(!withSources.success, "client-supplied sources rejected");
      if (!withSources.success) {
        assertEqual(describeValidationError(withSources.error), "The request contained unexpected fields.", "unexpected fields message");
      }

      const badId = chatRequestSchema.safeParse({ conversationId: "../etc/passwd", message: "hi" });
      assert(!badId.success, "path-like conversation id rejected");

      const badType = chatRequestSchema.safeParse({ message: "hello", researchMode: "yes" });
      assert(!badType.success, "non-boolean researchMode rejected");

      const title = renameConversationSchema.safeParse({ title: "   " });
      assert(!title.success, "blank title rejected");
      if (!title.success) {
        assertEqual(describeValidationError(title.error), "Title cannot be empty.", "title message");
      }
      const longTitle = renameConversationSchema.safeParse({ title: "x".repeat(81) });
      assert(!longTitle.success, "overlong title rejected");
    });

    await test("conversation titles are derived safely and bounded", () => {
      const title = generateConversationTitle(
        "  Compare   **LangChain** and LlamaIndex with their advantages and disadvantages in detail please  ",
      );
      assert(title.length <= 80, "title bounded");
      assert(!title.includes("*"), "markdown markers stripped");
      assert(title.startsWith("Compare LangChain and LlamaIndex"), `unexpected title: ${title}`);
      assertEqual(generateConversationTitle("   "), "New chat", "empty fallback");
      const fenced = generateConversationTitle("```js\nconst secret = 1;\n```");
      assert(!fenced.includes("const"), "code fences stripped from title");
    });

    await test("sidebar grouping and clock formatting work for fixed timestamps", () => {
      const now = new Date(2026, 11, 23, 12, 0, 0);
      const groups = groupConversationsByDate(
        [
          { id: "a", title: "Today chat", researchMode: false, createdAt: now.toISOString(), updatedAt: new Date(2026, 11, 23, 9, 0, 0).toISOString(), messageCount: 2 },
          { id: "b", title: "Yesterday chat", researchMode: false, createdAt: now.toISOString(), updatedAt: new Date(2026, 11, 22, 9, 0, 0).toISOString(), messageCount: 2 },
          { id: "c", title: "Week chat", researchMode: false, createdAt: now.toISOString(), updatedAt: new Date(2026, 11, 18, 9, 0, 0).toISOString(), messageCount: 2 },
          { id: "d", title: "Old chat", researchMode: false, createdAt: now.toISOString(), updatedAt: new Date(2026, 10, 1, 9, 0, 0).toISOString(), messageCount: 2 },
        ],
        now,
      );
      assertEqual(groups.map((group) => group.label).join(","), "Today,Yesterday,Previous 7 days,Older", "group labels");
      assertEqual(groups[0]?.items[0]?.id, "a", "today item");
      assertEqual(groupConversationsByDate([]).length, 0, "empty input");
      assertEqual(formatClockTime("not-a-date"), "", "invalid date");
      assert(formatClockTime(new Date(2026, 11, 23, 15, 42, 0).toISOString()).includes("3:42"), "clock formatting");
    });
  } finally {
    TavilySearch.prototype.invoke = originalTavilyInvoke;
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    console.error("\nFailures:");
    for (const failure of failures) console.error(` - ${failure}`);
    process.exit(1);
  }
}

void main();
