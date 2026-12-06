import { BlobReader, BlobWriter, Uint8ArrayWriter, ZipReader, type Entry, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";
import { readBlob } from "@anyfile/viewer-protocol";

export const ORA_KRITA_LIMITS = {
  entries: 20_000,
  /** Compressed ZIP budget (whole archive). */
  archiveBytes: 512 * 1024 * 1024,
  /** One decompressed entry: XML or a single layer / merged PNG. */
  entryBytes: 256 * 1024 * 1024,
  /** Sum of decompressed entry bytes. */
  expandedBytes: 512 * 1024 * 1024,
};

export class PackageLimitError extends Error {}
export class PackageEncryptedError extends Error {}

const SUPPORTED_METHODS = new Set([0, 8]);
const EOCD_SEARCH_BYTES = 22 + 0xffff + 20;

/**
 * Verifies the tail holds a ZIP end-of-central-directory record before handing the blob to
 * `@zip.js/zip.js`, which otherwise falls back to an unbounded backward scan on malformed files.
 */
async function hasZipEndRecord(file: Blob, signal: AbortSignal): Promise<boolean> {
  const offset = Math.max(0, file.size - EOCD_SEARCH_BYTES);
  const tail = await readBlob(file.slice(offset, file.size), signal);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let index = tail.byteLength - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) return true;
  }
  return false;
}

/**
 * Read-only view over an OpenRaster / Krita ZIP container. Only the entries the
 * viewer needs are decompressed on demand; the central directory is indexed once.
 */
export class OraKritaPackage {
  private readonly readers: ZipReader<unknown>[] = [];
  private readonly entries = new Map<string, FileEntry>();
  private expanded = 0;

  private constructor(private readonly signal: AbortSignal) {}

  static async open(file: Blob, signal: AbortSignal) {
    if (file.size > ORA_KRITA_LIMITS.archiveBytes) throw new PackageLimitError("Archive exceeds the size limit.");
    if (!(await hasZipEndRecord(file, signal))) throw new Error("Missing ZIP end of central directory.");
    const pkg = new OraKritaPackage(signal);
    try {
      await pkg.mount(file);
      return pkg;
    } catch (error) {
      await pkg.close();
      throw error;
    }
  }

  get names(): ReadonlySet<string> {
    return new Set(this.entries.keys());
  }

  has(path: string): boolean {
    return this.entries.has(path);
  }

  async text(path: string): Promise<string> {
    return new TextDecoder("utf-8").decode(await this.bytes(path));
  }

  async bytes(path: string): Promise<Uint8Array> {
    const entry = this.entry(path);
    try {
      return await entry.getData(new Uint8ArrayWriter(), { signal: this.signal });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw error;
    }
  }

  async blob(path: string, type: string): Promise<Blob> {
    return this.entry(path).getData(new BlobWriter(type), { signal: this.signal });
  }

  async close() {
    await Promise.all(this.readers.splice(0).map((reader) => reader.close().catch(() => undefined)));
  }

  private entry(path: string) {
    const entry = this.entries.get(path);
    if (!entry) throw new Error(`Missing package entry ${path}.`);
    if (entry.encrypted || !SUPPORTED_METHODS.has(entry.compressionMethod)) throw new PackageEncryptedError("Encrypted entry.");
    if (entry.uncompressedSize > ORA_KRITA_LIMITS.entryBytes) throw new PackageLimitError("Package entry exceeds the limit.");
    if (this.expanded + entry.uncompressedSize > ORA_KRITA_LIMITS.expandedBytes) throw new PackageLimitError("Expanded package exceeds the limit.");
    this.expanded += entry.uncompressedSize;
    return entry;
  }

  private async mount(blob: Blob) {
    const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false, useCompressionStream: true });
    this.readers.push(reader);
    for await (const entry of reader.getEntriesGenerator()) {
      if (this.signal.aborted) throw new DOMException("Viewer operation aborted.", "AbortError");
      if (this.entries.size >= ORA_KRITA_LIMITS.entries) throw new PackageLimitError("Too many package entries.");
      if (isFile(entry)) this.entries.set(entry.filename.normalize("NFC"), entry);
    }
  }
}

function isFile(entry: Entry): entry is FileEntry {
  return !entry.directory;
}
