import { importRuntime } from "@anyfile/runtime-assets";
import type { BookEntry, BookSource } from "@anyfile/archive-metadata-viewer/book-source";

import { inspectMobi, MOBI_LIMITS } from "./probe";

/** Same libmobi build the Web viewer loads from `/vendor/`. */
export const LIBMOBI_RUNTIME = "libmobi/0.12-anyfile.2/mobi.js";

interface MobiModule {
  HEAPU8: Uint8Array;
  UTF8ToString(pointer: number): string;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _open_book(pointer: number, size: number): number;
  _close_book(): void;
  _part_count(): number;
  _part_name(i: number): number;
  _part_type(i: number): number;
  _part_size(i: number): number;
  _part_data(i: number): number;
  _book_title(): number;
}

export interface DecodedBook {
  readonly entries: (BookEntry & { type: string })[];
  readonly title: string;
  readonly palm: boolean;
}

export class MobiDecodeError extends Error {
  constructor(readonly code: "protected" | "invalid-file" | "resource-limit" | "unsupported-environment") {
    super(code);
  }
}

/**
 * Keeps decoded parts in memory for the duration of one extraction so `read` can fetch
 * a chapter without a second WASM pass. Calls are serialized per worker.
 */
export class MobiDocument implements BookSource {
  readonly entries: Map<string, BookEntry>;
  private constructor(
    readonly decoded: DecodedBook,
    private readonly parts: Map<string, Uint8Array>,
  ) {
    this.entries = new Map(decoded.entries.map((entry) => [entry.filename, entry]));
  }

  /** Decodes `file` once and retains part bytes until `dispose()`. */
  static async open(file: File, runtimeUrl: string, wasmBinary: Uint8Array, signal: AbortSignal): Promise<MobiDocument> {
    const info = await inspectMobi(file, signal, true);
    if (!info) throw new MobiDecodeError("invalid-file");
    if (info.protected) throw new MobiDecodeError("protected");
    let mod: MobiModule;
    try {
      mod = await (await importRuntime<{ default(options: { wasmBinary: Uint8Array }): Promise<MobiModule> }>(runtimeUrl)).default({ wasmBinary });
    } catch {
      throw new MobiDecodeError("unsupported-environment");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pointer = mod._malloc(bytes.length);
    if (!pointer) throw new MobiDecodeError("resource-limit");
    const parts = new Map<string, Uint8Array>();
    const entries: (BookEntry & { type: string })[] = [];
    try {
      mod.HEAPU8.set(bytes, pointer);
      const status = mod._open_book(pointer, bytes.length);
      if (status) throw new MobiDecodeError(status === 2 || status === 4 ? "protected" : status === 3 ? "resource-limit" : "invalid-file");
      let total = 0;
      for (let i = 0; i < mod._part_count(); i++) {
        const filename = mod.UTF8ToString(mod._part_name(i));
        const type = mod.UTF8ToString(mod._part_type(i));
        const size = mod._part_size(i);
        total += size;
        if (total > MOBI_LIMITS.output) throw new MobiDecodeError("resource-limit");
        parts.set(filename, mod.HEAPU8.slice(mod._part_data(i), mod._part_data(i) + size));
        entries.push({ filename, type, uncompressedSize: size, directory: false });
      }
      return new MobiDocument({ entries, title: mod.UTF8ToString(mod._book_title()), palm: info.palm }, parts);
    } finally {
      mod._close_book();
      mod._free(pointer);
    }
  }

  async read(path: string, limit: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const bytes = this.parts.get(path);
    if (!bytes) throw new MobiDecodeError("invalid-file");
    if (bytes.length > limit) throw new MobiDecodeError("resource-limit");
    return bytes.slice();
  }

  async dispose(): Promise<void> {
    this.parts.clear();
  }
}
