import { NextResponse } from "next/server";
import type { z } from "zod";
import { AppError, logServerError, toUserFacingError } from "@/lib/ai/errors";
import type { ApiErrorBody, ApiErrorCode } from "@/types/chat";
import { describeValidationError } from "./schemas";

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  INVALID_REQUEST: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  CONFIG_ERROR: 503,
  AUTH_ERROR: 502,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  PROVIDER_ERROR: 502,
  NETWORK_ERROR: 503,
  EMPTY_RESPONSE: 502,
  LIMIT_REACHED: 429,
  INTERNAL_ERROR: 500,
  ABORTED: 499,
};

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function jsonError(
  code: ApiErrorCode,
  message: string,
  status = STATUS_BY_CODE[code],
): NextResponse {
  const body: ApiErrorBody = { error: { code, message } };
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Validate an unknown JSON value with a Zod schema, returning a 400 response on failure. */
export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  value: unknown,
): { ok: true; data: T } | { ok: false; response: NextResponse } {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    response: jsonError("INVALID_REQUEST", describeValidationError(result.error)),
  };
}

/** Read and parse a JSON body; empty bodies are treated as `{}`. */
export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const text = await request.text();
  if (!text.trim()) return { ok: true, data: {} };
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonError("INVALID_REQUEST", "Request body must be valid JSON."),
    };
  }
}

/**
 * Convert any thrown error into a safe JSON error response. Unknown errors are
 * logged (with secrets redacted) and replaced by a generic message so stack
 * traces, database errors and provider details never reach the browser.
 */
export function errorResponse(error: unknown, context: string): NextResponse {
  if (error instanceof AppError) {
    return jsonError(error.code, error.userMessage, error.httpStatus);
  }
  const mapped = toUserFacingError(error);
  if (mapped.code === "INTERNAL_ERROR") {
    logServerError(context, error);
    return jsonError(
      "INTERNAL_ERROR",
      "Something went wrong on the server. Please try again.",
    );
  }
  logServerError(context, error);
  return jsonError(mapped.code, mapped.message, STATUS_BY_CODE[mapped.code]);
}

/** A minimal SSE response around a stream of pre-encoded events. */
export function sseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
