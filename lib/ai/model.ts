import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { missingEnvError } from "./errors";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export interface CreateChatModelOptions {
  temperature?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
}

export function getGeminiModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

/**
 * Create the Gemini chat model used by the LangChain agent.
 * GOOGLE_API_KEY is read on the server only — it is never exposed to the client.
 */
export function createChatModel(
  options: CreateChatModelOptions = {},
): ChatGoogleGenerativeAI {
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) {
    throw missingEnvError("GOOGLE_API_KEY");
  }

  return new ChatGoogleGenerativeAI({
    model: getGeminiModelName(),
    apiKey,
    temperature: options.temperature ?? 0.3,
    maxOutputTokens: options.maxOutputTokens ?? 8192,
    maxRetries: options.maxRetries ?? 2,
  });
}
