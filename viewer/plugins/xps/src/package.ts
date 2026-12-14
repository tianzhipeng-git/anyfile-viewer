import { parseXmlDocument } from "@anyfile/runtime-assets/xml";
import { abortError, readBlob } from "@anyfile/viewer-protocol";
import { BlobReader, ZipReader, type Entry, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";

import { XPS_LIMITS } from "./limits";
import { descendantsNamed } from "./xml";

export class XpsLimitError extends Error {}
export class XpsFormatError extends Error {}

const SUPPORTED_METHODS = new Set([0, 8]);
const PIECE = /^(.*)\/\[(\d+)\](\.last)?\.piece$/;
const EOCD_SEARCH_BYTES = 22 + 0xffff + 20;

async function hasZipEndRecord(file: Blob, signal: AbortSignal) {
  const offset = Math.max(0, file.size - EOCD_SEARCH_BYTES);
  const tail = new Uint8Array(await readBlob(file.slice(offset, file.size), signal));
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let index = tail.byteLength - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) return true;
  }
  return false;
}

function concatTwo(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

export interface Relationship {
  readonly type: string;
  /** Resolved part name (no leading slash, no fragment). */
  readonly target: string;
}

/** OPC part names compare case-insensitively and may be percent-encoded. */
export function partKey(name: string) {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // Keep malformed escapes verbatim.
  }
  return decoded.replace(/^\/+/, "").toLowerCase();
}

/** Resolves a part URI relative to `base` (a part name). Strips any fragment. */
export function resolvePart(base: string, uri: string) {
  const target = uri.trim().split("#")[0] ?? "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return undefined; // external (http:, file:…)
  const segments = target.startsWith("/") ? [] : base.replace(/^\/+/, "").split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}

/** Part URI fragment (e.g. a TrueType collection face index or link target name). */
export function uriFragment(uri: string) {
  const index = uri.indexOf("#");
  return index < 0 ? undefined : uri.slice(index + 1);
}

export function decodeXmlText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes[0] === 0x3c && bytes[1] === 0x00) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0x00 && bytes[1] === 0x3c) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Read-only view over the OPC/ZIP container, reassembling interleaved `[n].piece` parts. */
export class XpsPackage {
  private readonly parts = new Map<string, FileEntry[]>();
  private readonly relCache = new Map<string, Promise<Relationship[]>>();

  private constructor(
    private readonly reader: ZipReader<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  static async open(file: Blob, signal: AbortSignal) {
    if (!(await hasZipEndRecord(file, signal))) throw new XpsFormatError("Missing ZIP end of central directory.");
    const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, useCompressionStream: true });
    const pkg = new XpsPackage(reader, signal);
    try {
      const pieces = new Map<string, { index: number; last: boolean; entry: FileEntry }[]>();
      let count = 0;
      for await (const entry of reader.getEntriesGenerator()) {
        if (signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
        if (++count > XPS_LIMITS.entries) throw new XpsLimitError("Too many package entries.");
        if (!isFile(entry)) continue;
        const piece = PIECE.exec(entry.filename);
        if (piece) {
          const key = partKey(piece[1]!);
          const list = pieces.get(key) ?? [];
          list.push({ index: Number(piece[2]), last: !!piece[3], entry });
          pieces.set(key, list);
        } else {
          pkg.parts.set(partKey(entry.filename), [entry]);
        }
      }
      for (const [key, list] of pieces) {
        list.sort((a, b) => a.index - b.index);
        const complete = list.every((item, index) => item.index === index) && list.at(-1)?.last;
        if (complete && !pkg.parts.has(key)) pkg.parts.set(key, list.map((item) => item.entry));
      }
      return pkg;
    } catch (error) {
      await pkg.close();
      throw error;
    }
  }

  get names(): readonly string[] {
    return [...this.parts.keys()];
  }

  has(part: string) {
    return this.parts.has(partKey(part));
  }

  size(part: string) {
    return this.parts.get(partKey(part))?.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  }

  async bytes(part: string, limit: number): Promise<Uint8Array> {
    const chunks = await this.readChunks(part, limit);
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async blob(part: string, limit: number): Promise<Blob> {
    const chunks = await this.readChunks(part, limit);
    return new Blob(chunks);
  }

  /** Streams and decodes an XML part (single or interleaved `.piece` entries) directly without a full raw buffer copy. */
  async text(part: string, limit = XPS_LIMITS.xmlBytes): Promise<string> {
    const entries = this.entries(part, limit);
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
        if (combined[0] === 0x3c && combined[1] === 0x00) {
          decoder = new TextDecoder("utf-16le");
          parts.push(decoder.decode(combined, { stream: true }));
          return;
        }
        if (combined[0] === 0x00 && combined[1] === 0x3c) {
          decoder = new TextDecoder("utf-16be");
          parts.push(decoder.decode(combined, { stream: true }));
          return;
        }
        decoder = new TextDecoder("utf-8");
        parts.push(decoder.decode(combined, { stream: true }));
        return;
      }
      parts.push(decoder.decode(chunk, { stream: true }));
    };

    for (const entry of entries) {
      const output = new WritableStream<Uint8Array>({
        write: (chunk) => {
          if (this.signal.aborted) throw abortError();
          total += chunk.byteLength;
          if (total > limit) throw new XpsLimitError("Package part exceeds the limit.");
          if (chunk.byteLength > 0) feed(chunk);
        },
      });
      await entry.getData(output, { signal: this.signal });
      if (this.signal.aborted) throw abortError();
    }
    if (pending) return new TextDecoder("utf-8").decode(pending);
    if (decoder) parts.push(decoder.decode());
    return parts.join("");
  }

  private async readChunks(part: string, limit: number): Promise<Uint8Array<ArrayBuffer>[]> {
    const entries = this.entries(part, limit);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let total = 0;
    for (const entry of entries) {
      const output = new WritableStream<Uint8Array>({
        write: (chunk) => {
          if (this.signal.aborted) throw abortError();
          total += chunk.byteLength;
          if (total > limit) throw new XpsLimitError("Package part exceeds the limit.");
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          chunks.push(copy);
        },
      });
      await entry.getData(output, { signal: this.signal });
      if (this.signal.aborted) throw abortError();
    }
    return chunks;
  }

  /** Relationships of `part` from its `_rels/<name>.rels` sibling (empty when absent). */
  relationships(part: string): Promise<Relationship[]> {
    const normalized = part.replace(/^\/+/, "");
    const cached = this.relCache.get(partKey(normalized));
    if (cached) return cached;
    const slash = normalized.lastIndexOf("/");
    const relsPart = `${normalized.slice(0, slash + 1)}_rels/${normalized.slice(slash + 1)}.rels`;
    const promise = this.readRelationships(normalized, relsPart);
    this.relCache.set(partKey(normalized), promise);
    return promise;
  }

  async close() {
    await this.reader.close().catch(() => undefined);
  }

  private async readRelationships(source: string, relsPart: string) {
    if (!this.has(relsPart)) return [];
    const doc = parseXmlDocument(await this.text(relsPart), "application/xml");
    const result: Relationship[] = [];
    for (const node of descendantsNamed(doc.documentElement, "Relationship")) {
      if (node.getAttribute("TargetMode") === "External") continue;
      const target = resolvePart(source, node.getAttribute("Target") ?? "");
      if (target) result.push({ type: node.getAttribute("Type") ?? "", target });
    }
    return result;
  }

  private entries(part: string, limit: number) {
    const entries = this.parts.get(partKey(part));
    if (!entries) throw new XpsFormatError(`Missing package part ${part}.`);
    let size = 0;
    for (const entry of entries) {
      if (entry.encrypted || !SUPPORTED_METHODS.has(entry.compressionMethod)) throw new XpsFormatError("Unsupported ZIP entry.");
      size += entry.uncompressedSize;
    }
    if (size > limit) throw new XpsLimitError("Package part exceeds the limit.");
    return entries;
  }
}

function isFile(entry: Entry): entry is FileEntry {
  return !entry.directory;
}
