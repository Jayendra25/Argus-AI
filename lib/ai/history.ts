import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import {
  MAX_HISTORY_ASSISTANT_CHARS,
  MAX_HISTORY_MESSAGES,
} from "./constants";

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Convert stored conversation turns into LangChain messages for the agent.
 *
 * - Only the most recent turns are kept so the prompt stays bounded.
 * - Consecutive messages with the same role (for example a user message whose
 *   previous answer failed) are merged, because Gemini expects alternating roles.
 * - A leading assistant message is dropped for the same reason.
 */
export function buildModelMessages(history: HistoryTurn[]): BaseMessage[] {
  const recent = history
    .slice(-MAX_HISTORY_MESSAGES)
    .filter((turn) => turn.content.trim().length > 0);

  while (recent.length > 0 && recent[0].role === "assistant") {
    recent.shift();
  }

  const merged: HistoryTurn[] = [];
  for (const turn of recent) {
    let content = turn.content.trim();
    if (turn.role === "assistant" && content.length > MAX_HISTORY_ASSISTANT_CHARS) {
      content = `${content.slice(0, MAX_HISTORY_ASSISTANT_CHARS).trimEnd()}\n\n[Earlier response truncated]`;
    }

    const previous = merged.at(-1);
    if (previous && previous.role === turn.role) {
      previous.content = `${previous.content}\n\n${content}`;
    } else {
      merged.push({ role: turn.role, content });
    }
  }

  return merged.map((turn) =>
    turn.role === "user"
      ? new HumanMessage(turn.content)
      : new AIMessage(turn.content),
  );
}
