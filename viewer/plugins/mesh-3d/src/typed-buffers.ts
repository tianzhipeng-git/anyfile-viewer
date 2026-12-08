export type StreamSource = Blob | ArrayBuffer | Uint8Array;

export const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024;

export function sourceByteLength(source: StreamSource): number {
  return source instanceof Blob ? source.size : source.byteLength;
}

export async function readSlice(source: StreamSource, start: number, end: number): Promise<Uint8Array> {
  const total = sourceByteLength(source);
  const clampedStart = Math.max(0, Math.min(start, total));
  const clampedEnd = Math.max(clampedStart, Math.min(end, total));
  if (source instanceof Uint8Array) return source.subarray(clampedStart, clampedEnd);
  if (source instanceof ArrayBuffer) return new Uint8Array(source, clampedStart, clampedEnd - clampedStart);
  return new Uint8Array(await source.slice(clampedStart, clampedEnd).arrayBuffer());
}

export async function forEachChunk(
  source: StreamSource,
  onChunk: (chunk: Uint8Array, offset: number) => void,
  chunkSize = DEFAULT_CHUNK_SIZE,
): Promise<void> {
  const total = sourceByteLength(source);
  for (let offset = 0; offset < total; offset += chunkSize) {
    const chunk = await readSlice(source, offset, offset + chunkSize);
    onChunk(chunk, offset);
  }
}

export interface LineStreamOptions {
  maxLineLength?: number;
  joinBackslash?: boolean;
  chunkSize?: number;
}

export async function forEachLine(
  source: StreamSource,
  onLine: (line: string) => void,
  options: LineStreamOptions = {},
): Promise<void> {
  const maxLineLength = options.maxLineLength ?? 65536;
  const joinBackslash = options.joinBackslash ?? false;
  const decoder = new TextDecoder("utf-8");
  let pending = "";
  let continued = "";

  const emitRaw = (raw: string) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (joinBackslash) {
      if (line.endsWith("\\")) {
        continued += line.slice(0, -1);
        if (continued.length > maxLineLength) throw new RangeError("Line record budget");
        return;
      }
      if (continued) {
        const joined = continued + line;
        continued = "";
        if (joined.length > maxLineLength) throw new RangeError("Line record budget");
        onLine(joined);
        return;
      }
    }
    if (line.length > maxLineLength) throw new RangeError("Line record budget");
    onLine(line);
  };

  await forEachChunk(source, (chunk) => {
    pending += decoder.decode(chunk, { stream: true });
    let start = 0;
    let end: number;
    while ((end = pending.indexOf("\n", start)) >= 0) {
      emitRaw(pending.slice(start, end));
      start = end + 1;
    }
    pending = start ? pending.slice(start) : pending;
    if (pending.length + continued.length > maxLineLength + 1) throw new RangeError("Line record budget");
  }, options.chunkSize);

  pending += decoder.decode();
  if (pending || continued) emitRaw(pending);
}

export class Float32Builder {
  private buffer: Float32Array;
  private count = 0;
  private readonly maxLength: number;

  constructor(initialCapacity = 1024, maxLength = Infinity) {
    this.maxLength = maxLength;
    this.buffer = new Float32Array(Math.min(Math.max(16, initialCapacity), maxLength));
  }

  get length(): number {
    return this.count;
  }

  get data(): Float32Array {
    return this.buffer;
  }

  private ensure(extra: number): void {
    const needed = this.count + extra;
    if (needed > this.maxLength) throw new RangeError("Float32 buffer budget");
    if (needed <= this.buffer.length) return;
    let nextCap = this.buffer.length;
    while (nextCap < needed) nextCap = Math.min(this.maxLength, Math.max(nextCap * 2, needed));
    const next = new Float32Array(nextCap);
    next.set(this.buffer.subarray(0, this.count));
    this.buffer = next;
  }

  push2(a: number, b: number): void {
    this.ensure(2);
    const i = this.count;
    this.buffer[i] = a;
    this.buffer[i + 1] = b;
    this.count = i + 2;
  }

  push3(a: number, b: number, c: number): void {
    this.ensure(3);
    const i = this.count;
    this.buffer[i] = a;
    this.buffer[i + 1] = b;
    this.buffer[i + 2] = c;
    this.count = i + 3;
  }

  finish(): Float32Array {
    if (this.count === this.buffer.length) return this.buffer;
    return this.buffer.slice(0, this.count);
  }
}

export class Uint32Builder {
  private buffer: Uint32Array;
  private count = 0;
  private readonly maxLength: number;

  constructor(initialCapacity = 1024, maxLength = Infinity) {
    this.maxLength = maxLength;
    this.buffer = new Uint32Array(Math.min(Math.max(16, initialCapacity), maxLength));
  }

  get length(): number {
    return this.count;
  }

  private ensure(extra: number): void {
    const needed = this.count + extra;
    if (needed > this.maxLength) throw new RangeError("Uint32 buffer budget");
    if (needed <= this.buffer.length) return;
    let nextCap = this.buffer.length;
    while (nextCap < needed) nextCap = Math.min(this.maxLength, Math.max(nextCap * 2, needed));
    const next = new Uint32Array(nextCap);
    next.set(this.buffer.subarray(0, this.count));
    this.buffer = next;
  }

  push3(a: number, b: number, c: number): void {
    this.ensure(3);
    const i = this.count;
    this.buffer[i] = a;
    this.buffer[i + 1] = b;
    this.buffer[i + 2] = c;
    this.count = i + 3;
  }

  finish(): Uint32Array {
    if (this.count === this.buffer.length) return this.buffer;
    return this.buffer.slice(0, this.count);
  }
}
