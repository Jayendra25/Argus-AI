import {
  DEFAULT_CONVERSATION_TITLE,
  MAX_TITLE_LENGTH,
  type ChatMessage,
  type ConversationDetail,
  type ConversationSummary,
  type MessageRole,
  type Source,
} from "@/types/chat";
import { prisma } from "./prisma";

type ConversationRow = {
  id: string;
  title: string;
  researchMode: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type MessageRow = {
  id: number;
  conversationId: string;
  role: string;
  content: string;
  researchMode: boolean;
  sources: string | null;
  createdAt: Date;
};

/**
 * Sources are always produced on the server by the search tool. When reading them
 * back from SQLite we validate the shape so corrupted rows can never break the UI.
 */
export function parseStoredSources(raw: string | null): Source[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const sources: Source[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.id !== "string" ||
      typeof record.url !== "string" ||
      typeof record.title !== "string"
    ) {
      continue;
    }

    let url: URL;
    try {
      url = new URL(record.url);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;

    const domain =
      typeof record.domain === "string" && record.domain.length > 0
        ? record.domain
        : url.hostname.replace(/^www\./, "");

    sources.push({
      id: record.id,
      title: record.title,
      url: url.toString(),
      domain,
      ...(typeof record.snippet === "string" && record.snippet.length > 0
        ? { snippet: record.snippet }
        : {}),
      ...(typeof record.publishedDate === "string" &&
      record.publishedDate.length > 0
        ? { publishedDate: record.publishedDate }
        : {}),
      ...(typeof record.score === "number" && Number.isFinite(record.score)
        ? { score: record.score }
        : {}),
    });
  }
  return sources;
}

function serializeSources(sources: Source[]): string | null {
  return sources.length > 0 ? JSON.stringify(sources) : null;
}

function toMessage(row: MessageRow): ChatMessage {
  const role: MessageRole = row.role === "assistant" ? "assistant" : "user";
  return {
    id: row.id,
    conversationId: row.conversationId,
    role,
    content: row.content,
    researchMode: row.researchMode,
    sources: parseStoredSources(row.sources),
    createdAt: row.createdAt.toISOString(),
  };
}

function toSummary(
  row: ConversationRow,
  messageCount: number,
): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    researchMode: row.researchMode,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    messageCount,
  };
}

/** Derive a short, readable conversation title from the first user message. */
export function generateConversationTitle(message: string): string {
  const cleaned = message
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~|[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return DEFAULT_CONVERSATION_TITLE;

  const words = cleaned.split(" ");
  let title = "";
  for (const word of words) {
    const candidate = title ? `${title} ${word}` : word;
    if (candidate.length > 64) break;
    title = candidate;
  }
  if (!title) title = cleaned.slice(0, 64);
  if (cleaned.length > title.length) title = `${title.trimEnd()}…`;

  return title.slice(0, MAX_TITLE_LENGTH);
}

function requireOwnerId(userId: string): string {
  const normalized = userId.trim();
  if (!normalized) {
    throw new Error("Authenticated user ID is required.");
  }
  return normalized;
}

export async function listConversations(
  userId: string,
): Promise<ConversationSummary[]> {
  const ownerId = requireOwnerId(userId);
  const rows = await prisma.conversation.findMany({
    where: { userId: ownerId },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: { _count: { select: { messages: true } } },
  });
  return rows.map((row) => toSummary(row, row._count.messages));
}

export async function getConversationDetail(
  userId: string,
  id: string,
): Promise<ConversationDetail | null> {
  const ownerId = requireOwnerId(userId);
  const row = await prisma.conversation.findFirst({
    where: { id, userId: ownerId },
    include: {
      messages: { orderBy: { id: "asc" } },
      _count: { select: { messages: true } },
    },
  });
  if (!row) return null;

  return {
    ...toSummary(row, row._count.messages),
    messages: row.messages.map(toMessage),
  };
}

export async function createConversation(
  userId: string,
  input?: {
    title?: string;
    researchMode?: boolean;
  },
): Promise<ConversationDetail> {
  const ownerId = requireOwnerId(userId);
  const row = await prisma.conversation.create({
    data: {
      userId: ownerId,
      title: input?.title ?? DEFAULT_CONVERSATION_TITLE,
      researchMode: input?.researchMode ?? false,
    },
    include: { _count: { select: { messages: true } } },
  });
  return { ...toSummary(row, 0), messages: [] };
}

export async function renameConversation(
  userId: string,
  id: string,
  title: string,
): Promise<ConversationSummary | null> {
  const ownerId = requireOwnerId(userId);
  const updated = await prisma.conversation.updateMany({
    where: { id, userId: ownerId },
    data: { title },
  });
  if (updated.count === 0) return null;

  const row = await prisma.conversation.findFirst({
    where: { id, userId: ownerId },
    include: { _count: { select: { messages: true } } },
  });
  return row ? toSummary(row, row._count.messages) : null;
}

export async function deleteConversation(
  userId: string,
  id: string,
): Promise<boolean> {
  const ownerId = requireOwnerId(userId);
  const result = await prisma.conversation.deleteMany({
    where: { id, userId: ownerId },
  });
  return result.count > 0;
}

export async function clearConversation(
  userId: string,
  id: string,
): Promise<ConversationDetail | null> {
  const ownerId = requireOwnerId(userId);
  return prisma.$transaction(async (tx) => {
    const updated = await tx.conversation.updateMany({
      where: { id, userId: ownerId },
      data: {
        title: DEFAULT_CONVERSATION_TITLE,
        researchMode: false,
        updatedAt: new Date(),
      },
    });
    if (updated.count === 0) return null;

    await tx.message.deleteMany({
      where: { conversationId: id, conversation: { userId: ownerId } },
    });

    const row = await tx.conversation.findFirst({
      where: { id, userId: ownerId },
      include: {
        messages: { orderBy: { id: "asc" } },
        _count: { select: { messages: true } },
      },
    });
    if (!row) return null;

    return {
      ...toSummary(row, row._count.messages),
      messages: row.messages.map(toMessage),
    };
  });
}

/**
 * Persist the user's message immediately. For a brand-new conversation the row is
 * created together with the first message so abandoned drafts never hit the database.
 */
export async function persistUserMessage(input: {
  userId: string;
  conversationId?: string;
  message: string;
  researchMode: boolean;
}): Promise<{
  conversationId: string;
  conversationTitle: string;
  userMessageId: number;
  isNewConversation: boolean;
}> {
  const ownerId = requireOwnerId(input.userId);
  const { message, researchMode } = input;

  if (input.conversationId) {
    const conversationId = input.conversationId;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.conversation.findFirst({
        where: { id: conversationId, userId: ownerId },
        select: { id: true, title: true },
      });
      if (!existing) {
        throw new ConversationNotFoundError();
      }

      // A cleared conversation gets a fresh title from its next first message.
      const nextTitle =
        existing.title === DEFAULT_CONVERSATION_TITLE
          ? generateConversationTitle(message)
          : existing.title;

      const updated = await tx.conversation.updateMany({
        where: { id: existing.id, userId: ownerId },
        data: { title: nextTitle, researchMode, updatedAt: new Date() },
      });
      if (updated.count === 0) {
        throw new ConversationNotFoundError();
      }

      const created = await tx.message.create({
        data: {
          conversationId: existing.id,
          role: "user",
          content: message,
          researchMode,
        },
        select: { id: true },
      });

      return {
        conversationId: existing.id,
        conversationTitle: nextTitle,
        userMessageId: created.id,
        isNewConversation: false,
      };
    });
  }

  const title = generateConversationTitle(message);
  const created = await prisma.conversation.create({
    data: {
      userId: ownerId,
      title,
      researchMode,
      messages: {
        create: {
          role: "user",
          content: message,
          researchMode,
        },
      },
    },
    include: { messages: { select: { id: true } } },
  });

  return {
    conversationId: created.id,
    conversationTitle: created.title,
    userMessageId: created.messages[0]?.id ?? 0,
    isNewConversation: true,
  };
}

/**
 * Recent user/assistant turns for the agent, oldest first. The cut-off is by
 * message count (not characters) here; `buildModelMessages` applies the final
 * token-budget trimming and role merging.
 */
export async function getHistoryMessages(
  userId: string,
  conversationId: string,
  take = 32,
): Promise<Array<{ role: MessageRole; content: string }>> {
  const ownerId = requireOwnerId(userId);
  const rows = await prisma.message.findMany({
    where: { conversationId, conversation: { userId: ownerId } },
    orderBy: { id: "desc" },
    take,
    select: { role: true, content: true },
  });
  return rows.reverse().map((row) => ({
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
  }));
}

export class ConversationNotFoundError extends Error {
  constructor() {
    super("Conversation not found");
    this.name = "ConversationNotFoundError";
  }
}

/** Load lightweight history for the agent and prepare a regeneration, if requested. */
export async function prepareRegeneration(
  userId: string,
  conversationId: string,
): Promise<{
  conversationTitle: string;
  researchMode: boolean;
  messages: Array<{ id: number; role: MessageRole; content: string }>;
}> {
  const ownerId = requireOwnerId(userId);
  return prisma.$transaction(async (tx) => {
    const conversation = await tx.conversation.findFirst({
      where: { id: conversationId, userId: ownerId },
      include: { messages: { orderBy: { id: "asc" } } },
    });
    if (!conversation) throw new ConversationNotFoundError();

    const messages = conversation.messages.map((m) => ({
      id: m.id,
      role: (m.role === "assistant" ? "assistant" : "user") as MessageRole,
      content: m.content,
    }));

    const last = messages.at(-1);
    if (last?.role === "assistant") {
      await tx.message.deleteMany({
        where: {
          id: last.id,
          conversationId,
          conversation: { userId: ownerId },
        },
      });
      messages.pop();
    }

    if (messages.length === 0 || messages.at(-1)?.role !== "user") {
      throw new NothingToRegenerateError();
    }

    return {
      conversationTitle: conversation.title,
      researchMode: conversation.researchMode,
      messages,
    };
  });
}

export class NothingToRegenerateError extends Error {
  constructor() {
    super("Nothing to regenerate");
    this.name = "NothingToRegenerateError";
  }
}

export async function saveAssistantMessage(input: {
  userId: string;
  conversationId: string;
  content: string;
  researchMode: boolean;
  sources: Source[];
  /** Updated conversation title (only changes when a previously empty chat gets named). */
  conversationTitle?: string;
}): Promise<{ message: ChatMessage; conversationTitle: string }> {
  const ownerId = requireOwnerId(input.userId);
  const { conversationId, content, researchMode, sources } = input;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.conversation.updateMany({
      where: { id: conversationId, userId: ownerId },
      data: {
        researchMode,
        updatedAt: new Date(),
        ...(input.conversationTitle
          ? { title: input.conversationTitle }
          : {}),
      },
    });
    if (updated.count === 0) {
      throw new ConversationNotFoundError();
    }

    const conversation = await tx.conversation.findFirst({
      where: { id: conversationId, userId: ownerId },
      select: { title: true },
    });
    if (!conversation) {
      throw new ConversationNotFoundError();
    }

    const created = await tx.message.create({
      data: {
        conversationId,
        role: "assistant",
        content,
        researchMode,
        sources: serializeSources(sources),
      },
    });

    return {
      message: toMessage(created),
      conversationTitle: conversation.title,
    };
  });
}
