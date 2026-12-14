import { BlobReader, ZipReader, type Entry, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";
import { abortError, readBlob } from "@anyfile/viewer-protocol";

import { OFD_LIMITS } from "./limits";

export class OfdLimitError extends Error {}
export class OfdFormatError extends Error {}

const SUPPORTED_METHODS = new Set([0, 8]);
/** End-of-central-directory is within this distance of EOF: 22 bytes + max 65535-byte comment, plus a ZIP64 locator record. */
const EOCD_SEARCH_BYTES = 22 + 0xffff + 20;

/**
 * Verifies the tail holds a ZIP end-of-central-directory record. Without this, `@zip.js/zip.js` falls back to a full
 * `file.arrayBuffer()` (and an unbounded backward scan) when the EOCD is absent, breaking the 512 MiB oversized guard.
 */
async function hasZipEndRecord(file: Blob, signal: AbortSignal) {
  const offset = Math.max(0, file.size - EOCD_SEARCH_BYTES);
  const tail = new Uint8Array(await readBlob(file.slice(offset, file.size), signal));
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let index = tail.byteLength - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) return true; // "PK\x05\x06"
  }
  return false;
}

/** Package paths compare case-insensitively (producers disagree on `Tpls` vs `TPLS`). */
function key(path: string) {
  return path.replace(/^\/+/, "").toLowerCase();
}

/** Directory of a package path, with trailing slash (empty for the root). */
export function dirOf(path: string) {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash + 1);
}

/** Joins an `ST_Loc` onto a base directory: absolute when it starts with `/`, else relative. */
export function joinLoc(baseDir: string, loc: string) {
  const target = loc.trim().replace(/\\/g, "/");
  const segments = target.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

/** Read-only view over the OFD ZIP container. */
export class OfdPackage {
  private readonly entries = new Map<string, FileEntry>();

  private constructor(
    private readonly reader: ZipReader<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  static async open(file: Blob, signal: AbortSignal) {
    if (!(await hasZipEndRecord(file, signal))) throw new OfdFormatError("Missing ZIP end of central directory.");
    const reader = new ZipReader(new BlobReader(file), {
      useWebWorkers: false,
      useCompressionStream: true,
      // Invoice generators write slightly irregular archives; tolerate them like desktop readers do.
      strictness: "tolerant",
    });
    const pkg = new OfdPackage(reader, signal);
    try {
      let count = 0;
      for await (const entry of reader.getEntriesGenerator()) {
        if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
        if (++count > OFD_LIMITS.entries) throw new OfdLimitError("Too many package entries.");
        if (isFile(entry)) pkg.entries.set(key(entry.filename), entry);
      }
      return pkg;
    } catch (error) {
      await pkg.close();
      throw error;
    }
  }

  has(path: string) {
    return this.entries.has(key(path));
  }

  /**
   * Resolves a location written in `baseDir`. Non-conforming producers write package-root
   * relative paths without the leading slash, so the root is tried as a fallback.
   */
  resolve(baseDir: string, loc: string | null | undefined): string | undefined {
    if (!loc?.trim()) return undefined;
    const relative = joinLoc(baseDir, loc);
    if (this.has(relative)) return relative;
    const rooted = joinLoc("", loc);
    return this.has(rooted) ? rooted : undefined;
  }

  async bytes(path: string, limit: number): Promise<Uint8Array> {
    const entry = this.validatedEntry(path, limit);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const output = new WritableStream<Uint8Array>({
      write: (chunk) => {
        if (this.signal.aborted) throw abortError();
        total += chunk.byteLength;
        if (total > limit) throw new OfdLimitError("Package part exceeds the limit.");
        const copy = new Uint8Array(chunk.byteLength);
        copy.set(chunk);
        chunks.push(copy);
      },
    });
    await entry.getData(output, { signal: this.signal });
    if (this.signal.aborted) throw abortError();
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  /** Streams and decodes an XML part directly without materializing a full raw byte buffer. */
  async text(path: string, limit = OFD_LIMITS.xmlBytes): Promise<string> {
    const entry = this.validatedEntry(path, limit);
    let total = 0;
    let decoder: TextDecoder | undefined;
    let pending: Uint8Array | undefined;
    const parts: string[] = [];

    const feed = (chunk: Uint8Array) => {
      if (!decoder) {
        const combined = pending ? concatTwo(pending, chunk) : chunk;
        if (combined.byteLength < 2) {
          pending = combined.slice();
          return;
        }
        pending = undefined;
        if (combined[0] === 0xff && combined[1] === 0xfe) {
          decoder = new TextDecoder("utf-16le");
          parts.push(decoder.decode(combined.subarray(2), { stream: true }));
          return;
        }
        if (combined[0] === 0xfe && combined[1] === 0xff) {
          decoder = new TextDecoder("utf-16be");
          parts.push(decoder.decode(combined.subarray(2), { stream: true }));
          return;
        }
        decoder = new TextDecoder("utf-8");
        parts.push(decoder.decode(combined, { stream: true }));
        return;
      }
      parts.push(decoder.decode(chunk, { stream: true }));
    };

    const output = new WritableStream<Uint8Array>({
      write: (chunk) => {
        if (this.signal.aborted) throw abortError();
        total += chunk.byteLength;
        if (total > limit) throw new OfdLimitError("Package part exceeds the limit.");
        if (chunk.byteLength > 0) feed(chunk);
      },
    });
    await entry.getData(output, { signal: this.signal });
    if (this.signal.aborted) throw abortError();
    if (pending) return new TextDecoder("utf-8").decode(pending);
    if (decoder) parts.push(decoder.decode());
    return parts.join("");
  }

  private validatedEntry(path: string, limit: number): FileEntry {
    const entry = this.entries.get(key(path));
    if (!entry) throw new OfdFormatError(`Missing package part ${path}.`);
    if (entry.encrypted || !SUPPORTED_METHODS.has(entry.compressionMethod)) throw new OfdFormatError("Unsupported ZIP entry.");
    if (entry.uncompressedSize > limit) throw new OfdLimitError("Package part exceeds the limit.");
    return entry;
  }

  async close() {
    await this.reader.close().catch(() => undefined);
  }
}

function concatTwo(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function isFile(entry: Entry): entry is FileEntry {
  return !entry.directory;
}
