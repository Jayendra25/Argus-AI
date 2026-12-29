import type { Source } from "@/types/chat";
import { SEARCH_LIMITS } from "../constants";

/**
 * Mutable state scoped to a single agent run. A fresh state object is created
 * for every request, so sources and search counters can never leak between
 * conversations or users.
 */
export interface ResearchRunState {
  researchMode: boolean;
  searchLimit: number;
  searchCount: number;
  analysisCount: number;
  /** Insertion-ordered map of citation id ("S1") -> Source. */
  sources: Map<string, Source>;
  /** User-facing notices (search unavailable, rate limited, …) raised by tools. */
  notices: string[];
}

export function createRunState(researchMode: boolean): ResearchRunState {
  return {
    researchMode,
    searchLimit: researchMode
      ? SEARCH_LIMITS.research
      : SEARCH_LIMITS.normal,
    searchCount: 0,
    analysisCount: 0,
    sources: new Map<string, Source>(),
    notices: [],
  };
}

export function listSources(state: ResearchRunState): Source[] {
  return Array.from(state.sources.values());
}

export function addNotice(state: ResearchRunState, message: string): void {
  if (!state.notices.includes(message)) {
    state.notices.push(message);
  }
}

export function nextSourceId(state: ResearchRunState): string {
  return `S${state.sources.size + 1}`;
}
