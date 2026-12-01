import type { BinarySource, ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

export const OVERSIZED_VIRTUAL_FILE_BYTES = 512 * 1024 * 1024;
export const DEFAULT_EXTRACTOR_MAX_SINGLE_READ_BYTES = 32 * 1024 * 1024;
export const DEFAULT_EXTRACTOR_OVERSIZED_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
export const DEFAULT_PROBE_MAX_SLICE_BYTES = 1 * 1024 * 1024;
const VIRTUAL_STREAM_CHUNK_BYTES = 64 * 1024;

export interface IoStats {
  readonly readCount: number;
  readonly maxSingleReadBytes: number;
  readonly totalBytesRead: number;
  readonly fullFileReads: number;
  readonly violations: readonly string[];
}

export interface IoBudget {
  readonly maxSingleReadBytes?: number;
  readonly maxTotalBytesRead?: number;
}

export interface IoInstrumentationOptions extends IoBudget {
  /** Reject any `file.slice(start, end)` whose range exceeds this byte length. */
  readonly maxSliceBytes?: number;
  /** Reject direct full-file reads (`file.arrayBuffer/text/bytes/stream`) on the root File. */
  readonly forbidFullFileRead?: boolean;
}

export interface IoTracker {
  stats(): IoStats;
  reset(): void;
}

export class IoComplianceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IoComplianceError";
  }
}

interface InternalTracker extends IoTracker {
  recordRead(length: number, label: string, isFullFileRead: boolean): void;
  checkSlice(length: number, label: string): void;
}

export function createIoTracker(options: IoInstrumentationOptions = {}): InternalTracker {
  let readCount = 0;
  let maxSingleReadBytes = 0;
  let totalBytesRead = 0;
  let fullFileReads = 0;
  const violations: string[] = [];

  const fail = (message: string): never => {
    violations.push(message);
    throw new IoComplianceError(message);
  };

  return {
    recordRead(length: number, label: string, isFullFileRead: boolean): void {
      const normalized = Math.max(0, length);
      readCount += 1;
      if (normalized > maxSingleReadBytes) maxSingleReadBytes = normalized;
      totalBytesRead += normalized;
      if (isFullFileRead) fullFileReads += 1;

      if (options.forbidFullFileRead && isFullFileRead) {
        fail(`${label}: direct full-file read (${normalized} bytes) is forbidden.`);
      }
      if (options.maxSingleReadBytes !== undefined && normalized > options.maxSingleReadBytes) {
        fail(
          `${label}: single read of ${normalized} bytes exceeded limit of ${options.maxSingleReadBytes} bytes.`,
        );
      }
      if (options.maxTotalBytesRead !== undefined && totalBytesRead > options.maxTotalBytesRead) {
        fail(
          `${label}: cumulative reads of ${totalBytesRead} bytes exceeded budget of ${options.maxTotalBytesRead} bytes.`,
        );
      }
    },
    checkSlice(length: number, label: string): void {
      const normalized = Math.max(0, length);
      if (options.maxSliceBytes !== undefined && normalized > options.maxSliceBytes) {
        fail(`${label}: slice of ${normalized} bytes exceeded limit of ${options.maxSliceBytes} bytes.`);
      }
    },
    stats(): IoStats {
      return {
        readCount,
        maxSingleReadBytes,
        totalBytesRead,
        fullFileReads,
        violations: [...violations],
      };
    },
    reset(): void {
      readCount = 0;
      maxSingleReadBytes = 0;
      totalBytesRead = 0;
      fullFileReads = 0;
      violations.length = 0;
    },
  };
}

function normalizeSliceRange(size: number, start?: number, end?: number): [number, number] {
  const rawStart = start === undefined ? 0 : Math.trunc(Number(start));
  const rawEnd = end === undefined ? size : Math.trunc(Number(end));
  const clampedStart = rawStart < 0 ? Math.max(size + rawStart, 0) : Math.min(rawStart, size);
  const clampedEnd = rawEnd < 0 ? Math.max(size + rawEnd, 0) : Math.min(rawEnd, size);
  return [clampedStart, Math.max(clampedStart, clampedEnd)];
}

function effectiveReadLength(size: number, offset: number, length: number): number {
  if (length <= 0 || offset >= size) return 0;
  const start = Math.max(0, offset);
  const end = Math.min(size, start + length);
  return Math.max(0, end - start);
}

export function instrumentBinarySource(
  source: BinarySource,
  tracker: InternalTracker,
): BinarySource {
  return {
    name: source.name,
    size: source.size,
    ...(source.filePath ? { filePath: source.filePath } : {}),
    async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
      const len = effectiveReadLength(source.size, offset, length);
      tracker.recordRead(len, `source.read(${offset}, ${length})`, false);
      return source.read(offset, length, signal);
    },
    readSync(offset: number, target: Uint8Array): number {
      const len = effectiveReadLength(source.size, offset, target.byteLength);
      tracker.recordRead(len, `source.readSync(${offset}, ${target.byteLength})`, false);
      return source.readSync(offset, target);
    },
    ...(source.mountEmscripten ? { mountEmscripten: source.mountEmscripten.bind(source) } : {}),
  };
}

function wrapBlob(blob: Blob, tracker: InternalTracker, isRootFile: boolean): Blob {
  const origSlice = blob.slice.bind(blob);
  const origArrayBuffer = blob.arrayBuffer.bind(blob);
  const origText = blob.text.bind(blob);
  const origStream = blob.stream.bind(blob);
  const origBytes =
    typeof (blob as Blob & { bytes?: () => Promise<Uint8Array<ArrayBuffer>> }).bytes === "function"
      ? (blob as Blob & { bytes: () => Promise<Uint8Array<ArrayBuffer>> }).bytes.bind(blob)
      : undefined;

  Object.defineProperty(blob, "slice", {
    configurable: true,
    value(start?: number, end?: number, contentType?: string): Blob {
      const [s, e] = normalizeSliceRange(blob.size, start, end);
      tracker.checkSlice(e - s, `file.slice(${start ?? 0}, ${end ?? blob.size})`);
      return wrapBlob(origSlice(start, end, contentType), tracker, false);
    },
  });
  Object.defineProperty(blob, "arrayBuffer", {
    configurable: true,
    value(): Promise<ArrayBuffer> {
      tracker.recordRead(blob.size, "file.arrayBuffer()", isRootFile);
      return origArrayBuffer();
    },
  });
  Object.defineProperty(blob, "text", {
    configurable: true,
    value(): Promise<string> {
      tracker.recordRead(blob.size, "file.text()", isRootFile);
      return origText();
    },
  });
  Object.defineProperty(blob, "bytes", {
    configurable: true,
    value(): Promise<Uint8Array<ArrayBuffer>> {
      tracker.recordRead(blob.size, "file.bytes()", isRootFile);
      return origBytes ? origBytes() : origArrayBuffer().then((buf) => new Uint8Array(buf));
    },
  });
  Object.defineProperty(blob, "stream", {
    configurable: true,
    value(): ReadableStream<Uint8Array<ArrayBuffer>> {
      tracker.recordRead(blob.size, "file.stream()", isRootFile);
      return origStream();
    },
  });
  return blob;
}

export function instrumentFile(file: File, tracker: InternalTracker): File {
  return wrapBlob(file, tracker, true) as File;
}

function materializeRange(
  seedBytes: Uint8Array,
  offset: number,
  length: number,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  if (offset < seedBytes.byteLength && length > 0) {
    const copyLen = Math.min(length, seedBytes.byteLength - offset);
    out.set(seedBytes.subarray(offset, offset + copyLen), 0);
  }
  return out;
}

function createVirtualBlobSlice(
  readRange: (offset: number, length: number) => Promise<Uint8Array<ArrayBuffer>>,
  rangeStart: number,
  rangeSize: number,
  contentType: string,
  tracker: InternalTracker,
  isRootFile: boolean,
  fileName?: string,
): Blob {
  const base = fileName !== undefined ? new File([], fileName, { type: contentType }) : new Blob([], { type: contentType });

  Object.defineProperty(base, "size", { configurable: true, value: rangeSize });

  Object.defineProperty(base, "slice", {
    configurable: true,
    value(start?: number, end?: number, nextType = ""): Blob {
      const [s, e] = normalizeSliceRange(rangeSize, start, end);
      tracker.checkSlice(e - s, `file.slice(${start ?? 0}, ${end ?? rangeSize})`);
      return createVirtualBlobSlice(readRange, rangeStart + s, e - s, nextType, tracker, false);
    },
  });

  const readAll = async (method: string): Promise<Uint8Array<ArrayBuffer>> => {
    tracker.recordRead(rangeSize, `file.${method}()`, isRootFile);
    return readRange(rangeStart, rangeSize);
  };

  Object.defineProperty(base, "arrayBuffer", {
    configurable: true,
    value: async (): Promise<ArrayBuffer> => (await readAll("arrayBuffer")).buffer,
  });
  Object.defineProperty(base, "text", {
    configurable: true,
    value: async (): Promise<string> => new TextDecoder().decode(await readAll("text")),
  });
  Object.defineProperty(base, "bytes", {
    configurable: true,
    value: (): Promise<Uint8Array<ArrayBuffer>> => readAll("bytes"),
  });
  Object.defineProperty(base, "stream", {
    configurable: true,
    value(): ReadableStream<Uint8Array<ArrayBuffer>> {
      if (isRootFile) {
        // Trigger forbidFullFileRead immediately (e.g. for probe()), without charging
        // the full virtual size upfront when streaming chunks is allowed.
        tracker.recordRead(0, "file.stream()", true);
      }
      let offset = 0;
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
          if (offset >= rangeSize) {
            controller.close();
            return;
          }
          const chunkLen = Math.min(VIRTUAL_STREAM_CHUNK_BYTES, rangeSize - offset);
          try {
            tracker.recordRead(chunkLen, "file.stream()", false);
            const bytes = await readRange(rangeStart + offset, chunkLen);
            offset += chunkLen;
            if (bytes.byteLength > 0) controller.enqueue(bytes);
            if (offset >= rangeSize) controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
    },
  });

  return base;
}

export function createVirtualFileFromSource(
  source: BinarySource,
  tracker: InternalTracker,
): File {
  return createVirtualBlobSlice(
    async (offset, length) => {
      const chunk = await source.read(offset, length);
      return new Uint8Array(chunk);
    },
    0,
    source.size,
    "application/octet-stream",
    tracker,
    true,
    source.name,
  ) as File;
}

/**
 * Creates a virtual oversized `BinarySource` and `File` claiming `virtualSize` bytes
 * (default 512 MiB) without allocating `virtualSize` in memory.
 */
export function createOversizedVirtualInputs(
  name: string,
  options?: {
    readonly seedBytes?: Uint8Array;
    readonly virtualSize?: number;
    readonly maxSingleReadBytes?: number;
    readonly maxSliceBytes?: number;
    readonly maxTotalBytesRead?: number;
    readonly forbidFullFileRead?: boolean;
  },
): {
  readonly source: BinarySource;
  readonly file: File;
  readonly tracker: IoTracker;
} {
  const virtualSize = options?.virtualSize ?? OVERSIZED_VIRTUAL_FILE_BYTES;
  const seed = options?.seedBytes ? new Uint8Array(options.seedBytes) : new Uint8Array(0);
  const tracker = createIoTracker({
    maxSingleReadBytes: options?.maxSingleReadBytes,
    maxSliceBytes: options?.maxSliceBytes,
    maxTotalBytesRead: options?.maxTotalBytesRead,
    forbidFullFileRead: options?.forbidFullFileRead,
  });

  const source: BinarySource = {
    name,
    size: virtualSize,
    async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const len = effectiveReadLength(virtualSize, offset, length);
      tracker.recordRead(len, `source.read(${offset}, ${length})`, false);
      return materializeRange(seed, Math.max(0, offset), len);
    },
    readSync(offset: number, target: Uint8Array): number {
      const len = effectiveReadLength(virtualSize, offset, target.byteLength);
      tracker.recordRead(len, `source.readSync(${offset}, ${target.byteLength})`, false);
      if (len === 0) return 0;
      const start = Math.max(0, offset);
      target.fill(0, 0, len);
      if (start < seed.byteLength) {
        const copyLen = Math.min(len, seed.byteLength - start);
        target.set(seed.subarray(start, start + copyLen), 0);
      }
      return len;
    },
  };

  const file = createVirtualBlobSlice(
    async (offset, length) => materializeRange(seed, offset, length),
    0,
    virtualSize,
    "application/octet-stream",
    tracker,
    true,
    name,
  ) as File;

  return { source, file, tracker };
}

/**
 * Verifies a Web/Agent `probe()` function only reads bounded slices (default <= 1 MiB)
 * and never performs full-file reads on an oversized (512 MiB) virtual File.
 */
export async function assertProbeBoundedReads(
  probe: (context: ProbeViewerContext) => Promise<ViewerSupportLevel>,
  fileName: string,
  options?: {
    readonly seedBytes?: Uint8Array;
    readonly virtualSize?: number;
    readonly maxSliceBytes?: number;
    readonly maxTotalBytesRead?: number;
  },
): Promise<{ readonly supportLevel: ViewerSupportLevel; readonly stats: IoStats }> {
  const maxSliceBytes = options?.maxSliceBytes ?? DEFAULT_PROBE_MAX_SLICE_BYTES;
  const { file, tracker } = createOversizedVirtualInputs(fileName, {
    seedBytes: options?.seedBytes,
    virtualSize: options?.virtualSize ?? OVERSIZED_VIRTUAL_FILE_BYTES,
    maxSingleReadBytes: maxSliceBytes,
    maxSliceBytes,
    maxTotalBytesRead: options?.maxTotalBytesRead,
    forbidFullFileRead: true,
  });

  const controller = new AbortController();
  const supportLevel = await probe({ file, signal: controller.signal });
  const stats = tracker.stats();
  if (stats.violations.length > 0) {
    throw new IoComplianceError(
      `[${fileName}] probe() violated bounded-read constraints: ${stats.violations.join("; ")}`,
    );
  }
  if (stats.fullFileReads > 0) {
    throw new IoComplianceError(`[${fileName}] probe() performed ${stats.fullFileReads} direct full-file read(s).`);
  }
  if (stats.maxSingleReadBytes > maxSliceBytes) {
    throw new IoComplianceError(
      `[${fileName}] probe() read ${stats.maxSingleReadBytes} bytes in a single operation (limit: ${maxSliceBytes}).`,
    );
  }
  return { supportLevel, stats };
}
