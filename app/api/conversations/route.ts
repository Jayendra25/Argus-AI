import { connection } from "next/server";
import { requireApiUser } from "@/lib/auth/session";
import { createConversation, listConversations } from "@/lib/db/conversations";
import {
  errorResponse,
  jsonOk,
  parseWithSchema,
  readJsonBody,
} from "@/lib/api/http";
import { createConversationSchema } from "@/lib/api/schemas";

/** List conversations belonging to the signed-in user, most recently updated first. */
export async function GET() {
  // Defer to request time: database reads are request-scoped and must not be
  // prerendered during `next build`.
  await connection();
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  try {
    const conversations = await listConversations(authResult.user.id);
    return jsonOk({ conversations });
  } catch (error) {
    return errorResponse(error, "conversations.list");
  }
}

/** Create an empty conversation owned by the signed-in user. */
export async function POST(request: Request) {
  const authResult = await requireApiUser();
  if (!authResult.ok) return authResult.response;

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = parseWithSchema(createConversationSchema, bodyResult.data);
  if (!parsed.ok) return parsed.response;

  try {
    const conversation = await createConversation(authResult.user.id, {
      ...(parsed.data.title ? { title: parsed.data.title } : {}),
      ...(parsed.data.researchMode !== undefined
        ? { researchMode: parsed.data.researchMode }
        : {}),
    });
    return jsonOk({ conversation }, 201);
  } catch (error) {
    return errorResponse(error, "conversations.create");
  }
}
