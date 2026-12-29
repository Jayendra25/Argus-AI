import { connection } from "next/server";
import { requireApiUser } from "@/lib/auth/session";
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

/** Fetch one conversation owned by the signed-in user with its messages. */
export async function GET(_request: Request, context: RouteContext) {
  await connection();
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  try {
    const conversation = await getConversationDetail(authResult.user.id, id);
    if (!conversation) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.get");
  }
}

/** Rename a conversation owned by the signed-in user. */
export async function PATCH(request: Request, context: RouteContext) {
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = parseWithSchema(renameConversationSchema, bodyResult.data);
  if (!parsed.ok) return parsed.response;

  try {
    const conversation = await renameConversation(
      authResult.user.id,
      id,
      parsed.data.title,
    );
    if (!conversation) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.rename");
  }
}

/** Delete a conversation owned by the signed-in user and all of its messages. */
export async function DELETE(_request: Request, context: RouteContext) {
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  const id = await readId(context);
  if (!id) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);

  try {
    const deleted = await deleteConversation(authResult.user.id, id);
    if (!deleted) return jsonError("NOT_FOUND", NOT_FOUND_MESSAGE);
    return jsonOk({ deleted: true, id });
  } catch (error) {
    return errorResponse(error, "conversations.delete");
  }
}
