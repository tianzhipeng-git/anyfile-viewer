import { sanitizeSvg } from "@anyfile/safe-svg-viewer/sanitize";

import type { NotebookImage } from "./parser";

export const MAX_SINGLE_IMAGE_BYTES = 16 * 1024 * 1024;
export const MAX_WEB_RENDERED_IMAGES = 100;
export const MAX_WEB_TOTAL_IMAGE_BYTES = 64 * 1024 * 1024;

const UTF8_ENCODER = new TextEncoder();
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export type DecodedNotebookImage =
  | {
    readonly ok: true;
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly sanitizedRemoved: number;
  }
  | {
    readonly ok: false;
    readonly reason: "too-large" | "invalid";
  };

/** Decodes a base64 payload into raw bytes while enforcing `maxBytes` before allocation. */
export function decodeBase64Bytes(raw: string, maxBytes: number): Uint8Array | "too-large" | "invalid" {
  const cleaned = raw.replace(/\s+/g, "");
  if (cleaned.length === 0) return "invalid";
  const padded = cleaned.length % 4 === 0
    ? cleaned
    : cleaned.length % 4 === 1
      ? null
      : cleaned.padEnd(cleaned.length + (4 - (cleaned.length % 4)), "=");
  if (!padded || !BASE64_PATTERN.test(padded)) return "invalid";

  const padding = padded.endsWith("==") ? 2 : padded.endsWith("=") ? 1 : 0;
  const estimatedBytes = (padded.length * 3) / 4 - padding;
  if (estimatedBytes <= 0) return "invalid";
  if (estimatedBytes > maxBytes) return "too-large";

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return "invalid";
  }
  if (binary.length > maxBytes) return "too-large";
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decodes an embedded notebook output image into bounded bytes.
 * SVG payloads are always sanitized via `@anyfile/safe-svg-viewer/sanitize`.
 */
export function decodeNotebookImage(image: NotebookImage, maxBytes: number): DecodedNotebookImage {
  if (image.mimeType === "image/svg+xml") {
    const rawBytes = UTF8_ENCODER.encode(image.payload);
    if (rawBytes.byteLength === 0) return { ok: false, reason: "invalid" };
    if (rawBytes.byteLength > maxBytes) return { ok: false, reason: "too-large" };
    const sanitized = sanitizeSvg(rawBytes);
    if (!sanitized) return { ok: false, reason: "invalid" };
    const bytes = UTF8_ENCODER.encode(sanitized.source);
    if (bytes.byteLength > maxBytes) return { ok: false, reason: "too-large" };
    return { ok: true, bytes, mimeType: image.mimeType, sanitizedRemoved: sanitized.removedItems };
  }

  const decoded = decodeBase64Bytes(image.payload, maxBytes);
  if (decoded === "too-large" || decoded === "invalid") {
    return { ok: false, reason: decoded };
  }
  return { ok: true, bytes: decoded, mimeType: image.mimeType, sanitizedRemoved: 0 };
}
