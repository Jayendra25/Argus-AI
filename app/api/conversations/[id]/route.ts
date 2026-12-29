import { connection } from "next/server";
import {
  deleteConversation,
  getConversationDetail,
  renameConversation,
} from "@/lib/db/conversations";
import {
  errorResponse,
  jsonError,
  jsonOk,
  parseWithSchema,
  readJsonBody,
} from "@/lib/api/http";
import { conversationIdSchema, renameConversationSchema } from "@/lib/api/schemas";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const NOT_FOUND_MESSAGE = "This conversation no longer exists.";

async function readId(context: RouteContext): Promise<string | null> {
  const { id } = await context.params;
  const parsed = conversationIdSchema.safeParse(id);
  return parsed.success ? parsed.data : null;
}

/** Fetch one conversation with its messages. */
export async function GET(_request: Request, context: RouteContext) {
  await connection();
  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  try {
    const conversation = await getConversationDetail(id);
    if (!conversation) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.get");
  }
}

/** Rename a conversation. */
export async function PATCH(request: Request, context: RouteContext) {
  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = parseWithSchema(renameConversationSchema, bodyResult.data);
  if (!parsed.ok) return parsed.response;

  try {
    const conversation = await renameConversation(id, parsed.data.title);
    if (!conversation) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.rename");
  }
}

/** Delete a conversation and all of its messages. */
export async function DELETE(_request: Request, context: RouteContext) {
  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  try {
    const deleted = await deleteConversation(id);
    if (!deleted) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ deleted: true, id });
  } catch (error) {
    return errorResponse(error, "conversations.delete");
  }
}
