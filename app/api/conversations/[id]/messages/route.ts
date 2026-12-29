import { requireApiUser } from "@/lib/auth/session";
import { clearConversation } from "@/lib/db/conversations";
import { errorResponse, jsonError, jsonOk } from "@/lib/api/http";
import { conversationIdSchema } from "@/lib/api/schemas";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Clear all messages in a conversation owned by the signed-in user. */
export async function DELETE(_request: Request, context: RouteContext) {
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  const { id: rawId } = await context.params;
  const parsedId = conversationIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return jsonError("NOT_FOUND", "This conversation no longer exists.");
  }

  try {
    const conversation = await clearConversation(
      authResult.user.id,
      parsedId.data,
    );
    if (!conversation) {
      return jsonError("NOT_FOUND", "This conversation no longer exists.");
    }
    return jsonOk({ conversation });
  } catch (error) {
    return errorResponse(error, "conversations.clear");
  }
}
