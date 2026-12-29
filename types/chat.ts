/**
 * Shared types used by both the API routes and the browser UI.
 * Keep this file free of server-only imports.
 */

export type MessageRole = "user" | "assistant";

export interface Source {
  /** Citation marker used in the answer, e.g. "S1". Matches the order of the Sources list. */
  id: string;
  title: string;
  url: string;
  /** Hostname without a leading "www.". */
  domain: string;
  /** Short excerpt returned by Tavily. Never rendered as HTML. */
  snippet?: string;
  publishedDate?: string;
  score?: number;
}

export interface ChatMessage {
  id: number;
  conversationId: string;
  role: MessageRole;
  content: string;
  researchMode: boolean;
  sources: Source[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  researchMode: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ConversationDetail extends ConversationSummary {
  messages: ChatMessage[];
}

export interface UserProfile {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
}

export type ApiErrorCode =
  | "INVALID_REQUEST"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "CONFIG_ERROR"
  | "AUTH_ERROR"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "PROVIDER_ERROR"
  | "NETWORK_ERROR"
  | "EMPTY_RESPONSE"
  | "LIMIT_REACHED"
  | "INTERNAL_ERROR"
  | "ABORTED";

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

export type StreamPhase =
  | "thinking"
  | "searching"
  | "analyzing"
  | "reviewing"
  | "writing";

/** Server-Sent Events emitted by POST /api/chat. */
export type ChatStreamEvent =
  | {
      type: "meta";
      conversationId: string;
      conversationTitle: string;
      userMessageId: number;
      researchMode: boolean;
    }
  | {
      type: "status";
      phase: StreamPhase;
      label: string;
      queries?: string[];
    }
  | { type: "sources"; sources: Source[] }
  | { type: "notice"; message: string }
  | { type: "delta"; text: string }
  | { type: "done"; message: ChatMessage; conversationTitle: string }
  | { type: "error"; code: ApiErrorCode; message: string };

/** Request body for POST /api/chat. Validated again on the server with Zod. */
export interface ChatRequest {
  conversationId?: string;
  message?: string;
  researchMode: boolean;
  regenerate?: boolean;
}

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_TITLE_LENGTH = 80;
export const DEFAULT_CONVERSATION_TITLE = "New chat";
