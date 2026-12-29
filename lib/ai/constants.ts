export const WEB_SEARCH_TOOL_NAME = "web_search";
export const ANALYZE_RESEARCH_TOOL_NAME = "analyze_research";

/** Maximum Tavily searches the agent may run per user turn. */
export const SEARCH_LIMITS = {
  normal: 2,
  research: 5,
} as const;

/** Maximum model calls per user turn (guards against runaway tool loops). */
export const MODEL_CALL_LIMITS = {
  normal: 5,
  research: 10,
} as const;

/** Maximum number of LangGraph super-steps per turn. */
export const RECURSION_LIMIT = 30;

/** How many previous messages are sent back to the model as history. */
export const MAX_HISTORY_MESSAGES = 16;
export const MAX_HISTORY_ASSISTANT_CHARS = 6000;

export const TAVILY_MAX_RESULTS = {
  normal: 4,
  research: 6,
} as const;

export const MODEL_TIMEOUT_MS = 1000 * 60 * 2;
