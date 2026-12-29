import { requireApiUser } from "@/lib/auth/session";
import {
  ConversationNotFoundError,
  NothingToRegenerateError,
  generateConversationTitle,
  getHistoryMessages,
  persistUserMessage,
  prepareRegeneration,
  saveAssistantMessage,
} from "@/lib/db/conversations";
import { AppError, logServerError, missingEnvError, toUserFacingError } from "@/lib/ai/errors";
import { runResearchAgent, type AgentEvent } from "@/lib/ai/agent";
import type { HistoryTurn } from "@/lib/ai/history";
import {
  errorResponse,
  jsonError,
  parseWithSchema,
  readJsonBody,
  sseResponse,
} from "@/lib/api/http";
import { chatRequestSchema } from "@/lib/api/schemas";
import {
  DEFAULT_CONVERSATION_TITLE,
  MAX_MESSAGE_LENGTH,
  type ChatStreamEvent,
} from "@/types/chat";

interface PreparedTurn {
  conversationId: string;
  conversationTitle: string;
  userMessageId: number;
  researchMode: boolean;
  history: HistoryTurn[];
  /** Set when a previously empty/default-titled chat earns a title from its first message. */
  titleOverride?: string;
}

export async function POST(request: Request) {
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;
  const userId = authResult.user.id;

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = parseWithSchema(chatRequestSchema, bodyResult.data);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const requestedResearchMode = body.researchMode ?? false;

  // Fail fast (before writing anything) when the server has no model key.
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) {
    return errorResponse(missingEnvError("GOOGLE_API_KEY"), "chat.config");
  }

  let prepared: PreparedTurn;
  try {
    if (body.regenerate) {
      if (!body.conversationId) {
        return jsonError(
          "INVALID_REQUEST",
          "A conversation is required to regenerate a response.",
        );
      }

      const regeneration = await prepareRegeneration(userId, body.conversationId);
      const lastUserMessage = regeneration.messages.at(-1);
      if (!lastUserMessage) {
        return jsonError(
          "INVALID_REQUEST",
          "There is no message to regenerate a response for.",
        );
      }

      const needsTitle = regeneration.conversationTitle === DEFAULT_CONVERSATION_TITLE;
      const titleOverride = needsTitle
        ? generateConversationTitle(lastUserMessage.content)
        : undefined;

      prepared = {
        conversationId: body.conversationId,
        conversationTitle: titleOverride ?? regeneration.conversationTitle,
        userMessageId: lastUserMessage.id,
        researchMode: body.researchMode ?? regeneration.researchMode,
        history: regeneration.messages.map(({ role, content }) => ({ role, content })),
        ...(titleOverride ? { titleOverride } : {}),
      };
    } else {
      const message = (body.message ?? "").trim();
      if (!message) {
        return jsonError("INVALID_REQUEST", "Message cannot be empty.");
      }
      if (message.length > MAX_MESSAGE_LENGTH) {
        return jsonError(
          "INVALID_REQUEST",
          `Message is too long. Keep it under ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`,
        );
      }

      const saved = await persistUserMessage({
        userId,
        conversationId: body.conversationId,
        message,
        researchMode: requestedResearchMode,
      });
      const history = await getHistoryMessages(userId, saved.conversationId);

      prepared = {
        conversationId: saved.conversationId,
        conversationTitle: saved.conversationTitle,
        userMessageId: saved.userMessageId,
        researchMode: requestedResearchMode,
        history,
      };
    }
  } catch (error) {
    if (error instanceof ConversationNotFoundError) {
      return jsonError(
        "NOT_FOUND",
        "This conversation no longer exists. Start a new chat to continue.",
      );
    }
    if (error instanceof NothingToRegenerateError) {
      return jsonError(
        "INVALID_REQUEST",
        "There is no response to regenerate yet. Send a message first.",
      );
    }
    return errorResponse(error, "chat.prepare");
  }

  const encoder = new TextEncoder();
  // The client's fetch AbortSignal fires `request.signal`; we forward it to the
  // agent and also abort when the response stream is cancelled.
  const runAbort = new AbortController();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent): void => {
        if (closed || runAbort.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      const onRequestAbort = () => runAbort.abort();
      if (request.signal.aborted) {
        runAbort.abort();
      } else {
        request.signal.addEventListener("abort", onRequestAbort, { once: true });
      }

      try {
        send({
          type: "meta",
          conversationId: prepared.conversationId,
          conversationTitle: prepared.conversationTitle,
          userMessageId: prepared.userMessageId,
          researchMode: prepared.researchMode,
        });
        send({
          type: "status",
          phase: "thinking",
          label: prepared.researchMode ? "Planning research" : "Thinking",
        });

        const forward = (event: AgentEvent): void => {
          if (runAbort.signal.aborted) return;
          send(event);
        };

        const result = await runResearchAgent({
          history: prepared.history,
          researchMode: prepared.researchMode,
          signal: runAbort.signal,
          onEvent: forward,
        });

        // A cancelled request never persists a partial answer.
        if (runAbort.signal.aborted) return;

        const saved = await saveAssistantMessage({
          userId,
          conversationId: prepared.conversationId,
          content: result.content,
          researchMode: prepared.researchMode,
          sources: result.sources,
          ...(prepared.titleOverride
            ? { conversationTitle: prepared.titleOverride }
            : {}),
        });

        send({
          type: "done",
          message: saved.message,
          conversationTitle: saved.conversationTitle,
        });
      } catch (error) {
        const aborted =
          runAbort.signal.aborted ||
          (error instanceof Error &&
            (error.name === "AbortError" || error.name === "APIUserAbortError"));

        if (!aborted) {
          if (!(error instanceof AppError)) {
            logServerError("chat.stream", error);
          } else if (error.code === "INTERNAL_ERROR") {
            logServerError("chat.stream", error);
          }
          const mapped = toUserFacingError(error);
          send({ type: "error", code: mapped.code, message: mapped.message });
        }
      } finally {
        request.signal.removeEventListener("abort", onRequestAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // The client may have already closed the stream.
          }
        }
      }
    },
    cancel() {
      closed = true;
      runAbort.abort();
    },
  });

  return sseResponse(stream);
}
