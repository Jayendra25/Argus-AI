import { clearConversation } from "@/lib/db/conversations";
import { errorResponse, jsonError, jsonOk } from "@/lib/api/http";
import { conversationIdSchema } from "@/lib/api/schemas";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Clear all messages in a conversation, keeping the conversation row. */
export async function DELETE(_request: Request, context: RouteContext) {
  const { id: rawId } = await context.params;
  const parsedId = conversationIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return jsonError("NOT_FOUND", "This conversation no longer exists.");
  }

  try {
    const conversation = await clearConversation(parsedId.data);
    if (!conversation) {
      return jsonError("NOT_FOUND", "This conversation no longer exists.");
    }
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.clear");
  }
}
