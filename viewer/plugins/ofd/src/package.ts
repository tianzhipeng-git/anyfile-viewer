import { abortError } from "@anyfile/viewer-protocol";
import {
  SUPPORTED_ZIP_METHODS,
  isZipFileEntry,
  openZipReader,
  readZipEntryBytes,
  readZipEntryText,
  type ZipFileEntry,
  type ZipReader,
} from "@anyfile/viewer-zip/bounded";

import { OFD_LIMITS } from "./limits";

export class OfdLimitError extends Error {}
export class OfdFormatError extends Error {}

const onLimitExceeded = () => new OfdLimitError("Package part exceeds the limit.");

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
  private readonly entries = new Map<string, ZipFileEntry>();

  private constructor(
    private readonly reader: ZipReader<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  static async open(file: Blob, signal: AbortSignal) {
    const reader = await openZipReader(file, signal, {
      // Invoice generators write slightly irregular archives; tolerate them like desktop readers do.
      strictness: "tolerant",
      onMissingEocd: () => new OfdFormatError("Missing ZIP end of central directory."),
    });
    const pkg = new OfdPackage(reader, signal);
    try {
      let count = 0;
      for await (const entry of reader.getEntriesGenerator()) {
        if (signal.aborted) throw abortError();
        if (++count > OFD_LIMITS.entries) throw new OfdLimitError("Too many package entries.");
        if (isZipFileEntry(entry)) pkg.entries.set(key(entry.filename), entry);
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
    return readZipEntryBytes(entry, limit, this.signal, { onLimitExceeded });
  }

  /** Streams and decodes an XML part directly without materializing a full raw byte buffer. */
  async text(path: string, limit = OFD_LIMITS.xmlBytes): Promise<string> {
    const entry = this.validatedEntry(path, limit);
    return readZipEntryText(entry, limit, this.signal, { detectUtf16: true, onLimitExceeded });
  }

  private validatedEntry(path: string, limit: number): ZipFileEntry {
    const entry = this.entries.get(key(path));
    if (!entry) throw new OfdFormatError(`Missing package part ${path}.`);
    if (entry.encrypted || !SUPPORTED_ZIP_METHODS.has(entry.compressionMethod)) throw new OfdFormatError("Unsupported ZIP entry.");
    if (entry.uncompressedSize > limit) throw onLimitExceeded();
    return entry;
  }

  async close() {
    await this.reader.close().catch(() => undefined);
  }
}
