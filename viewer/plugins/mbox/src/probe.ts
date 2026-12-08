import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

const HEADER_BYTES = 64 * 1024;

/** First line must be an mbox `From ` separator: `From <sender> <date>`. */
function looksLikeSeparator(line: string) {
  return /^From\s+\S+.*\d{4}/.test(line) || /^From\s+\S+@\S+/.test(line);
}

/**
 * Bounded header probe. mbox files begin with a `From ` separator line, and the first
 * message follows with RFC 5322 header lines. Requiring both avoids matching plain text
 * that merely starts with "From ".
 */
export async function probeMbox({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (file.size === 0) return 0;
  if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, HEADER_BYTES)).arrayBuffer());
  const text = new TextDecoder("utf-8", { fatal: false }).decode(head);
  const lines = text.split(/\r?\n/);
  if (lines.length === 0 || !looksLikeSeparator(lines[0])) return 0;

  // A real message header block appears before the first blank line.
  const blank = lines.findIndex((line, index) => index > 0 && line.trim() === "");
  const headerBlock = (blank === -1 ? lines.slice(1) : lines.slice(1, blank)).join("\n");
  const hasMessageHeaders = /^(subject|date|from|to|received|message-id|mime-version):/im.test(headerBlock);
  return hasMessageHeaders ? 3 : 0;
}
