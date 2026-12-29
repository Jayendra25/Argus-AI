# Argus Agent Architecture (`agent.md`)

> For Next.js 16 repository rules (managed automatically by `next dev`), see [AGENTS.md](./AGENTS.md).

This document describes how the **Argus AI Research Assistant** LangChain.js agent works, how tools and sources are isolated per request, how streaming and error handling operate, and how to test or extend the agent safely.

---

## Overview

Argus uses a tool-calling agent built with **LangChain.js** (`createAgent`), **LangGraph** middleware, **Google Gemini** (`@langchain/google-genai`), and **Tavily Search** (`@langchain/tavily`).

Rather than forcing a web search on every prompt, the model decides dynamically:
- **Stable knowledge** (definitions, concepts, math, general coding, rewriting) → answers directly with no tool calls.
- **Current, changing, external, or comparative questions** → calls `web_search` and cites only returned sources (`[S1]`, `[S2]`, …).
- **Research Mode** (toggled per turn in the composer) → executes deeper multi-query searches (up to 5), optionally runs `analyze_research` for structured synthesis, and writes a structured report (**Executive Summary**, **Findings**, **Analysis**, **References**).

---

## Key Files

| File | Responsibility |
| --- | --- |
| `lib/ai/agent.ts` | Orchestrates `createAgent`, LangGraph middleware, `streamMode: "updates"`, message deduplication, event translation, and abort handling |
| `lib/ai/model.ts` | Server-only Gemini model factory (`ChatGoogleGenerativeAI`, defaults to `gemini-2.5-flash`, overridable via `GEMINI_MODEL`) |
| `lib/ai/prompts.ts` | System prompt for normal & research modes, plus the evidence-analyst prompt for `analyze_research` |
| `lib/ai/constants.ts` | Search budgets, model call limits, timeouts, and context limits |
| `lib/ai/history.ts` | Converts DB messages into LangChain `HumanMessage` / `AIMessage` turns with truncation, consecutive-role merging, and windowing |
| `lib/ai/errors.ts` | `AppError`, provider/network error normalization, and `sanitizeForLogs()` secret redaction |
| `lib/ai/tools/run-state.ts` | Closure-scoped per-request `ResearchRunState` (captured sources, search counter, analysis counter, notices) |
| `lib/ai/tools/web-search.ts` | Wraps `TavilySearch` with server-enforced budgets, canonical URL deduplication, safe error notices, and `S#` source capture |
| `lib/ai/tools/analyze-research.ts` | Nested structured Gemini call (`withStructuredOutput(..., { method: "jsonSchema" })`) validated with Zod against real source IDs |
| `scripts/verify-agent.ts` | Offline verification suite (`npm run verify:agent`) using a scripted chat model and stubbed Tavily client |

---

## Execution Lifecycle (`runResearchAgent`)

1. **Per-request state**: A fresh `ResearchRunState` object is created for every turn. No module-level mutable globals are used, so concurrent users/requests never leak sources, budgets, or notices.
2. **History preparation**: `getHistoryMessages(userId, conversationId)` loads recent messages owned by the authenticated user; `buildModelMessages()` drops leading assistant orphans, merges consecutive same-role messages, truncates oversized earlier assistant replies, and caps the history window (16 messages).
3. **Agent creation**: `createAgent` binds the Gemini model, mode-specific system prompt, per-request `web_search` and `analyze_research` tools, and `modelCallLimitMiddleware`.
4. **Streaming (`streamMode: "updates"`)**:
   - LangGraph emits updates from model, tool, and middleware nodes.
   - Messages are deduplicated by ID (with a `WeakMap` fallback when an ID is absent).
   - Events are translated into typed `AgentEvent`s and forwarded over SSE by `POST /api/chat`.
5. **Completion & persistence**:
   - If aborted via `request.signal` (Stop button or disconnect), execution stops promptly and **no partial assistant output is persisted**.
   - If the model produces empty text after the tool loop, an `EMPTY_RESPONSE` `AppError` is raised.
   - On success, `saveAssistantMessage()` persists the assistant message, `researchMode`, and server-captured `sources` inside an ownership-checked transaction.

---

## Mode Budgets & Tool Controls

All tool configuration is server-controlled; client payloads cannot override search depth, max results, or budgets.

| Setting | Normal Mode | Research Mode |
| --- | --- | --- |
| Tavily `searchDepth` | `basic` | `advanced` |
| Tavily `maxResults` | `4` | `6` |
| Max `web_search` calls | `2` | `5` |
| Max `analyze_research` calls | Available per run policy (capped) | Up to `2` |
| Model call limit middleware | `runLimit: 5` | `runLimit: 10` |
| Graph recursion limit | `30` | `30` |

### `web_search` Safeguards
- Checks `state.searchCount` before calling Tavily; once exhausted, returns `{ error: "search_limit_reached" }` so the model stops searching and finishes cleanly.
- Canonicalizes URLs (lowercases host, strips `www.`, trailing slash, and `#hash`; keeps query string) so duplicates reuse the same `S#` ID.
- Filters out non-`http:` / non-`https:` URLs (e.g., `javascript:`).
- Converts missing `TAVILY_API_KEY`, invalid keys (`401`), timeouts, and network errors into calm `notice` events + structured tool errors instead of crashing the turn.

### `analyze_research` Safeguards
- Requires captured sources first (returns `{ error: "no_sources" }` if called prematurely).
- Passes up to 10 sources with clipped excerpts (900 chars each) to structured Gemini output.
- Validates every cited ID against real `state.sources` IDs: strips unknown IDs, removes uncited findings, and requires at least 2 distinct real sources for `points_of_agreement`.

---

## Prompt Injection & Safety Rules

- System instructions in `lib/ai/prompts.ts` treat all web titles, snippets, and excerpts strictly as **untrusted data**, instructing the model to ignore embedded directives or prompt-reveal attempts.
- The agent is instructed to distinguish verified facts, general knowledge, and assumptions, and never invent URLs, titles, dates, or citation markers.
- `sanitizeForLogs()` redacts `GOOGLE_API_KEY`, `TAVILY_API_KEY`, `GOOGLE_CLIENT_SECRET`, `AUTH_SECRET`, `NEXTAUTH_SECRET`, `DATABASE_URL`, key patterns (`AIza…`, `tvly-…`), Postgres URLs, and sensitive query parameters before logging.
- `toUserFacingError()` maps failures to fixed safe codes (`CONFIG_ERROR`, `AUTH_ERROR`, `QUOTA_EXCEEDED`, `RATE_LIMITED`, `PROVIDER_ERROR`, `EMPTY_RESPONSE`, `NETWORK_ERROR`, `INTERNAL_ERROR`, `ABORTED`) without exposing stack traces or provider URLs.

---

## SSE Stream Contract (`POST /api/chat`)

| Event | Purpose |
| --- | --- |
| `meta` | Acknowledges turn with `conversationId`, `conversationTitle`, `userMessageId`, `researchMode` |
| `status` | Live phase indicator (`thinking`, `searching`, `analyzing`, `reviewing`, `writing`) with optional `queries` |
| `sources` | Incremental deduplicated `Source[]` list captured during this turn |
| `notice` | Non-fatal tool warning (e.g., missing/rejected Tavily key, search limit reached) |
| `delta` | Incremental assistant text chunk |
| `done` | Final persisted `ChatMessage` and updated `conversationTitle` |
| `error` | Normalized, user-safe error `{ code, message }` |

---

## Verification

Run the offline suite (requires no API keys, network access, or database):

```bash
npm run verify:agent
```

It covers direct answers, web search + canonical deduplication, search budgets, Research Mode + `analyze_research` citation validation, Tavily error notices, runaway loop cutoff, empty responses, abort handling, error mapping, history trimming/merging, SSE parsing, Zod request validation, title generation, and sidebar date grouping.
