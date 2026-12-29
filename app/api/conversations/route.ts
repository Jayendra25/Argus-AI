import { connection } from "next/server";
import { createConversation, listConversations } from "@/lib/db/conversations";
import {
  errorResponse,
  jsonOk,
  parseWithSchema,
  readJsonBody,
} from "@/lib/api/http";
import { createConversationSchema } from "@/lib/api/schemas";

/** List conversations, most recently updated first. */
export async function GET() {
  // Defer to request time: SQLite is request-scoped data and must not be
  // prerendered during `next build`.
  await connection();
  try {
    const conversations = await listConversations();
    return jsonOk({ conversations });
  } catch (error) {
    return errorResponse(error, "conversations.list");
  }
}

/** Create an empty conversation. The UI creates conversations lazily on first send. */
export async function POST(request: Request) {
  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = parseWithSchema(createConversationSchema, bodyResult.data);
  if (!parsed.ok) return parsed.response;

  try {
    const conversation = await createConversation({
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
