import type { BinarySource } from "@anyfile/viewer-protocol";

export const MAX_SINGLE_READ_BYTES = 512 * 1024;
export const DEFAULT_METADATA_IO_BUDGET_BYTES = 4 * 1024 * 1024;
export const MAX_SUBTITLE_SCAN_BYTES = 32 * 1024 * 1024;
export const MAX_SUBTITLE_CUES = 10_000;
export const MAX_SUBTITLE_TEXT_BYTES = 4 * 1024 * 1024;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const latin1Decoder = new TextDecoder("latin1");

export class BoundedBinaryReader {
  private totalRead = 0;

  constructor(
    readonly source: BinarySource,
    private readonly signal: AbortSignal,
    private readonly maxTotalBytes: number,
  ) {}

  get bytesRead(): number {
    return this.totalRead;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    this.signal.throwIfAborted();
    if (offset < 0 || length <= 0 || offset >= this.source.size) return new Uint8Array(0);
    const clamped = Math.min(length, this.source.size - offset);
    if (this.totalRead + clamped > this.maxTotalBytes) {
      throw new BudgetExceededError(this.maxTotalBytes);
    }
    if (clamped <= MAX_SINGLE_READ_BYTES) {
      const chunk = await this.source.read(offset, clamped, this.signal);
      this.totalRead += chunk.byteLength;
      return chunk;
    }
    const out = new Uint8Array(clamped);
    let written = 0;
    while (written < clamped) {
      this.signal.throwIfAborted();
      const step = Math.min(MAX_SINGLE_READ_BYTES, clamped - written);
      const chunk = await this.source.read(offset + written, step, this.signal);
      if (chunk.byteLength === 0) break;
      out.set(chunk, written);
      written += chunk.byteLength;
      this.totalRead += chunk.byteLength;
    }
    return written === clamped ? out : out.subarray(0, written);
  }
}

export class BudgetExceededError extends Error {
  constructor(readonly limitBytes: number) {
    super(`Read budget exceeded (${limitBytes} bytes).`);
    this.name = "BudgetExceededError";
  }
}

export function decodeUtf8(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export function decodeLatin1(bytes: Uint8Array): string {
  return latin1Decoder.decode(bytes);
}

export function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  const end = Math.min(bytes.byteLength, offset + length);
  for (let i = offset; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

export function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) >>> 0) +
    (bytes[offset + 1]! << 16) +
    (bytes[offset + 2]! << 8) +
    bytes[offset + 3]!
  );
}

export function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]! +
    (bytes[offset + 1]! << 8) +
    (bytes[offset + 2]! << 16) +
    ((bytes[offset + 3]! << 24) >>> 0)
  );
}

export function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

export function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

export function readUint64BE(bytes: Uint8Array, offset: number): number {
  const hi = readUint32BE(bytes, offset);
  const lo = readUint32BE(bytes, offset + 4);
  return hi * 2 ** 32 + lo;
}

export function readUint64LE(bytes: Uint8Array, offset: number): number {
  const lo = readUint32LE(bytes, offset);
  const hi = readUint32LE(bytes, offset + 4);
  return hi * 2 ** 32 + lo;
}

export function normalizeLanguage(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.replace(/\0+$/g, "").trim();
  if (!trimmed || trimmed === "und" || trimmed === "```") return undefined;
  return trimmed;
}

export function sanitizeText(value: string): string {
  return value.replace(/\0/g, "").trim();
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "unknown";
  }
  const totalMs = Math.round(seconds * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const secStr = `${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${secStr}`;
  }
  return `${String(minutes).padStart(2, "0")}:${secStr}`;
}

export function formatSrtTimestamp(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

export function formatBitrate(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return "unknown";
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} kbps`;
  return `${Math.round(bps)} bps`;
}

export function estimateBitrate(sizeBytes: number, durationSeconds: number | null): number | null {
  if (!durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || sizeBytes <= 0) {
    return null;
  }
  return Math.round((sizeBytes * 8) / durationSeconds);
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
}
