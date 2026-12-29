import type {
  ApiErrorCode,
  ConversationDetail,
  ConversationSummary,
} from "@/types/chat";

export class ApiClientError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(code: ApiErrorCode, message: string, status = 0) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
  }
}

const NETWORK_MESSAGE =
  "Couldn't reach the server. Check your connection and try again.";
const GENERIC_MESSAGE = "Something went wrong. Please try again.";

/** Read a non-OK JSON response into a typed client error, never throwing. */
export async function toApiClientError(response: Response): Promise<ApiClientError> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const error = (body as { error?: unknown }).error;
      if (error && typeof error === "object") {
        const record = error as { code?: unknown; message?: unknown };
        if (typeof record.message === "string" && record.message.length > 0) {
          return new ApiClientError(
            (typeof record.code === "string"
              ? record.code
              : "INTERNAL_ERROR") as ApiErrorCode,
            record.message,
            response.status,
          );
        }
      }
    }
  } catch {
    // Fall through to a status-based message.
  }

  if (response.status === 401) {
    return new ApiClientError(
      "UNAUTHORIZED",
      "Your session expired. Please sign in again.",
      401,
    );
  }
  if (response.status === 404) {
    return new ApiClientError("NOT_FOUND", "That item no longer exists.", 404);
  }
  if (response.status === 429) {
    return new ApiClientError(
      "RATE_LIMITED",
      "Too many requests right now. Wait a moment and try again.",
      429,
    );
  }
  return new ApiClientError("INTERNAL_ERROR", GENERIC_MESSAGE, response.status);
}

async function requestJson<T>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiClientError("ABORTED", "The request was cancelled.");
    }
    throw new ApiClientError("NETWORK_ERROR", NETWORK_MESSAGE);
  }

  if (!response.ok) {
    throw await toApiClientError(response);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiClientError("INTERNAL_ERROR", GENERIC_MESSAGE, response.status);
  }
}

export const conversationsApi = {
  async list(): Promise<ConversationSummary[]> {
    const data = await requestJson<{ conversations: ConversationSummary[] }>(
      "/api/conversations",
    );
    return Array.isArray(data.conversations) ? data.conversations : [];
  },

  async get(id: string): Promise<ConversationDetail> {
    const data = await requestJson<{ conversation: ConversationDetail }>(
      `/api/conversations/${encodeURIComponent(id)}`,
    );
    return data.conversation;
  },

  async rename(id: string, title: string): Promise<ConversationSummary> {
    const data = await requestJson<{ conversation: ConversationSummary }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ title }) },
    );
    return data.conversation;
  },

  async remove(id: string): Promise<void> {
    await requestJson<{ deleted: boolean }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  async clear(id: string): Promise<ConversationDetail> {
    const data = await requestJson<{ conversation: ConversationDetail }>(
      `/api/conversations/${encodeURIComponent(id)}/messages`,
      { method: "DELETE" },
    );
    return data.conversation;
  },
};

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}
