import { abortError } from "@anyfile/viewer-protocol";
import {
  SUPPORTED_ZIP_METHODS,
  isZipFileEntry,
  openZipReader,
  readZipEntryBlob,
  readZipEntryBytes,
  type ZipFileEntry,
  type ZipReader,
} from "@anyfile/viewer-zip/bounded";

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

const onLimitExceeded = () => new PackageLimitError("Package entry exceeds the limit.");

/**
 * Read-only view over an OpenRaster / Krita ZIP container. Only the entries the
 * viewer needs are decompressed on demand; the central directory is indexed once.
 */
export class OraKritaPackage {
  private readonly readers: ZipReader<unknown>[] = [];
  private readonly entries = new Map<string, ZipFileEntry>();
  private expanded = 0;

  private constructor(private readonly signal: AbortSignal) {}

  static async open(file: Blob, signal: AbortSignal) {
    if (file.size > ORA_KRITA_LIMITS.archiveBytes) throw new PackageLimitError("Archive exceeds the size limit.");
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
    const { entry, limit } = this.entry(path);
    return readZipEntryBytes(entry, limit, this.signal, { onLimitExceeded });
  }

  async blob(path: string, type: string): Promise<Blob> {
    const { entry, limit } = this.entry(path);
    return readZipEntryBlob(entry, limit, this.signal, type, { onLimitExceeded });
  }

  async close() {
    await Promise.all(this.readers.splice(0).map((reader) => reader.close().catch(() => undefined)));
  }

  private entry(path: string) {
    const entry = this.entries.get(path);
    if (!entry) throw new Error(`Missing package entry ${path}.`);
    if (entry.encrypted || !SUPPORTED_ZIP_METHODS.has(entry.compressionMethod)) throw new PackageEncryptedError("Encrypted entry.");
    if (entry.uncompressedSize > ORA_KRITA_LIMITS.entryBytes) throw onLimitExceeded();
    const remaining = ORA_KRITA_LIMITS.expandedBytes - this.expanded;
    if (entry.uncompressedSize > remaining) throw new PackageLimitError("Expanded package exceeds the limit.");
    this.expanded += entry.uncompressedSize;
    return { entry, limit: Math.min(ORA_KRITA_LIMITS.entryBytes, remaining) };
  }

  private async mount(blob: Blob) {
    const reader = await openZipReader(blob, this.signal, {
      onMissingEocd: () => new Error("Missing ZIP end of central directory."),
    });
    this.readers.push(reader);
    for await (const entry of reader.getEntriesGenerator()) {
      if (this.signal.aborted) throw abortError();
      if (this.entries.size >= ORA_KRITA_LIMITS.entries) throw new PackageLimitError("Too many package entries.");
      if (isZipFileEntry(entry)) this.entries.set(entry.filename.normalize("NFC"), entry);
    }
  }
}
