import type { ApiErrorCode } from "@/types/chat";

/**
 * An error that is safe to show to the user. Anything else is normalised by
 * `toUserFacingError` so raw provider messages, stack traces and credentials
 * never reach the browser.
 */
export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly httpStatus: number;

  constructor(
    code: ApiErrorCode,
    userMessage: string,
    options?: { retryable?: boolean; httpStatus?: number; cause?: unknown },
  ) {
    super(userMessage, options?.cause ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.code = code;
    this.userMessage = userMessage;
    this.retryable = options?.retryable ?? false;
    this.httpStatus =
      options?.httpStatus ??
      (code === "INVALID_REQUEST"
        ? 400
        : code === "NOT_FOUND"
          ? 404
          : code === "RATE_LIMITED"
            ? 429
            : code === "CONFIG_ERROR"
              ? 503
              : 500);
  }
}

export interface UserFacingError {
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
}

export function missingEnvError(variable: "GOOGLE_API_KEY" | "TAVILY_API_KEY"): AppError {
  const what =
    variable === "GOOGLE_API_KEY"
      ? "The AI model isn't configured yet."
      : "Web search isn't configured yet.";
  return new AppError(
    "CONFIG_ERROR",
    `${what} Add ${variable} to your .env file and restart the server.`,
    { httpStatus: 503 },
  );
}

function getStringField(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : undefined;
}

function getNumberField(value: unknown, key: string): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

/** Normalise any thrown value into a safe, user-friendly error description. */
export function toUserFacingError(error: unknown): UserFacingError {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.userMessage,
      retryable: error.retryable,
    };
  }

  const name = error instanceof Error ? error.name : getStringField(error, "name") ?? "";
  const rawMessage =
    error instanceof Error ? error.message : getStringField(error, "message") ?? "";
  const message = rawMessage.toLowerCase();
  const status =
    getNumberField(error, "status") ??
    getNumberField(error, "statusCode") ??
    getNumberField(error, "code");
  const errorCode = getStringField(error, "code")?.toUpperCase() ?? "";

  if (
    name === "AbortError" ||
    name === "APIUserAbortError" ||
    message.includes("aborted") ||
    message.includes("user aborted")
  ) {
    return { code: "ABORTED", message: "The request was cancelled.", retryable: true };
  }

  // --- Gemini / Google Generative AI -------------------------------------
  if (
    message.includes("api_key_invalid") ||
    message.includes("api key not valid") ||
    message.includes("api key expired") ||
    message.includes("invalid api key") ||
    (status === 400 && message.includes("api key")) ||
    status === 401 ||
    status === 403
  ) {
    return {
      code: "AUTH_ERROR",
      message:
        "The Gemini API key was rejected. Check GOOGLE_API_KEY in your .env file and restart the server.",
      retryable: false,
    };
  }

  // A spending/billing quota stays exhausted until the plan changes, while a
  // plain 429 (including "Resource has been exhausted, check quota") is
  // transient rate limiting and worth retrying.
  if (
    message.includes("exceeded your current quota") ||
    message.includes("quota exceeded") ||
    message.includes("billing")
  ) {
    return {
      code: "QUOTA_EXCEEDED",
      message:
        "The Gemini API quota for this key has been reached. Check your plan and billing details, then try again.",
      retryable: false,
    };
  }

  if (
    status === 429 ||
    message.includes("resource_exhausted") ||
    message.includes("resource has been exhausted") ||
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    (status === 503 && message.includes("overloaded"))
  ) {
    return {
      code: "RATE_LIMITED",
      message:
        "Gemini is rate-limiting requests right now. Wait a few seconds and try again.",
      retryable: true,
    };
  }

  if (
    status === 404 ||
    message.includes("is not found for api version") ||
    message.includes("not supported for generatecontent") ||
    message.includes("models/") && message.includes("not found")
  ) {
    return {
      code: "CONFIG_ERROR",
      message:
        "The configured Gemini model isn't available for this API key. Check GEMINI_MODEL or remove it to use the default.",
      retryable: false,
    };
  }

  if (
    name === "ModelRefusalError" ||
    message.includes("prohibited_content") ||
    message.includes("safety") ||
    message.includes("blocked due to") ||
    message.includes("recitation")
  ) {
    return {
      code: "PROVIDER_ERROR",
      message:
        "The model declined to answer this request. Try rephrasing your question.",
      retryable: false,
    };
  }

  if (
    name === "EmptyContentError" ||
    message.includes("empty content") ||
    message.includes("empty response")
  ) {
    return {
      code: "EMPTY_RESPONSE",
      message: "The model returned an empty response. Try rephrasing your question.",
      retryable: true,
    };
  }

  // --- Network / transport ------------------------------------------------
  if (
    error instanceof TypeError &&
    (message.includes("fetch failed") || message.includes("network"))
  ) {
    return {
      code: "NETWORK_ERROR",
      message:
        "Couldn't reach the AI service. Check your internet connection and try again.",
      retryable: true,
    };
  }

  if (
    ["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(
      errorCode,
    ) ||
    name === "TimeoutError" ||
    message.includes("fetch failed") ||
    message.includes("socket hang up") ||
    message.includes("network error") ||
    message.includes("getaddrinfo") ||
    message.includes("timed out")
  ) {
    return {
      code: "NETWORK_ERROR",
      message:
        "Couldn't reach the AI service. Check your internet connection and try again.",
      retryable: true,
    };
  }

  return {
    code: "INTERNAL_ERROR",
    message: "Something went wrong while generating a response. Please try again.",
    retryable: true,
  };
}

/** Remove anything that looks like an API key, OAuth secret, or DB URL before writing to logs. */
export function sanitizeForLogs(input: string): string {
  let output = input;
  for (const secret of [
    process.env.GOOGLE_API_KEY,
    process.env.TAVILY_API_KEY,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.AUTH_SECRET,
    process.env.NEXTAUTH_SECRET,
    process.env.DATABASE_URL,
  ]) {
    if (secret && secret.length >= 8) {
      output = output.split(secret).join("[redacted]");
    }
  }
  return output
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[redacted-key]")
    .replace(/tvly-[0-9A-Za-z_-]{8,}/g, "[redacted-key]")
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[redacted-db-url]")
    .replace(/([?&](?:key|api_key|client_secret|access_token|id_token)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, 600);
}

export function logServerError(context: string, error: unknown): void {
  const name = error instanceof Error ? error.name : "UnknownError";
  const message = error instanceof Error ? error.message : String(error);
  const status = getNumberField(error, "status");
  console.error(
    `[argus] ${context}: ${name}${status ? ` (status ${status})` : ""} — ${sanitizeForLogs(message)}`,
  );
}
