import { z } from "zod";
import { MAX_MESSAGE_LENGTH, MAX_TITLE_LENGTH } from "@/types/chat";

/**
 * Zod schemas for every API request body and route parameter.
 *
 * These schemas double as an allow-list: unknown fields (for example a
 * client-supplied `sources` array) are rejected instead of trusted.
 */

export const conversationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid conversation id.");

/** Upper bound for the raw message payload; the trimmed length is checked separately. */
const RAW_MESSAGE_MAX = 20000;

export const chatRequestSchema = z
  .object({
    conversationId: conversationIdSchema.optional(),
    message: z.string().max(RAW_MESSAGE_MAX).optional(),
    researchMode: z.boolean().optional(),
    regenerate: z.boolean().optional(),
  })
  .strict();

export type ChatRequestInput = z.infer<typeof chatRequestSchema>;

export const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH).optional(),
    researchMode: z.boolean().optional(),
  })
  .strict();

export const renameConversationSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title cannot be empty.")
      .max(MAX_TITLE_LENGTH, `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`),
  })
  .strict();

export { MAX_MESSAGE_LENGTH };

/** Turn the first Zod issue into a short, user-readable sentence. */
export function describeValidationError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "The request was invalid.";

  const path = issue.path.join(".");
  switch (issue.code) {
    case "unrecognized_keys":
      return "The request contained unexpected fields.";
    case "too_small":
      return path === "title" || path === "message"
        ? `${capitalize(path)} cannot be empty.`
        : `The ${path || "request"} field is too short.`;
    case "too_big":
      return path === "message"
        ? `Message is too long. Keep it under ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`
        : `The ${path || "request"} field is too long.`;
    case "invalid_type":
      return "The request was malformed.";
    case "custom":
      return typeof issue.message === "string" && issue.message.length > 0
        ? issue.message
        : "The request was invalid. Check the fields and try again.";
    default:
      return "The request was invalid. Check the fields and try again.";
  }
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
