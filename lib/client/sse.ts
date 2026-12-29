import type { ChatStreamEvent } from "@/types/chat";

/**
 * Incremental Server-Sent Events parser for the chat stream.
 *
 * Network chunks can split an event anywhere, so incomplete frames stay in the
 * buffer until the blank-line separator arrives. Malformed frames are skipped
 * instead of breaking the rest of the response.
 */
export function createSseParser(onEvent: (event: ChatStreamEvent) => void) {
  let buffer = "";
  const separator = /\r?\n\r?\n/;

  const emitBlock = (block: string): void => {
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;

      try {
        const parsed: unknown = JSON.parse(payload);
        if (
          parsed &&
          typeof parsed === "object" &&
          typeof (parsed as { type?: unknown }).type === "string"
        ) {
          onEvent(parsed as ChatStreamEvent);
        }
      } catch {
        // Ignore a malformed frame; later frames may still be valid.
      }
    }
  };

  return {
    push(chunk: string): void {
      buffer += chunk;
      let match = separator.exec(buffer);
      while (match) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (block.trim().length > 0) emitBlock(block);
        match = separator.exec(buffer);
      }
    },
    /** Handle a final frame that was not terminated by a blank line. */
    flush(): void {
      if (buffer.trim().length > 0) emitBlock(buffer);
      buffer = "";
    },
  };
}
