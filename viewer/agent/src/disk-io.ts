import { closeSync, openAsBlob, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { abortError, type BinarySource } from "@anyfile/viewer-protocol";

/**
 * Read-only random-access `BinarySource` backed by a Node file descriptor.
 * Call `close()` when done to guarantee zero fd leaks.
 */
export class DiskBinarySource implements BinarySource {
  readonly name: string;
  readonly size: number;
  readonly filePath: string;
  private fd: number | null;

  constructor(filePath: string, size: number, name = basename(filePath)) {
    this.filePath = filePath;
    this.size = size;
    this.name = name;
    this.fd = openSync(filePath, "r");
  }

  private ensureFd(): number {
    if (this.fd === null) {
      throw new Error("DiskBinarySource has been closed.");
    }
    return this.fd;
  }

  async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) throw abortError();
    this.ensureFd();
    const start = Math.max(0, Math.min(offset, this.size));
    const count = Math.max(0, Math.min(length, this.size - start));
    if (count === 0) return new Uint8Array(0);

    const buffer = new Uint8Array(count);
    const bytesRead = this.readSync(start, buffer);
    if (signal?.aborted) throw abortError();
    return bytesRead === count ? buffer : buffer.subarray(0, bytesRead);
  }

  readSync(offset: number, target: Uint8Array): number {
    if (offset < 0 || offset >= this.size || target.byteLength === 0) return 0;
    const fd = this.ensureFd();
    const maxRead = Math.min(target.byteLength, this.size - offset);
    let total = 0;
    while (total < maxRead) {
      const n = readSync(fd, target, total, maxRead - total, offset + total);
      if (n <= 0) break;
      total += n;
    }
    return total;
  }

  close(): void {
    if (this.fd !== null) {
      try {
        closeSync(this.fd);
      } finally {
        this.fd = null;
      }
    }
  }
}

/** Read-only in-memory `BinarySource` for extracted nested entries (archives, email attachments). */
export class MemoryBinarySource implements BinarySource {
  readonly name: string;
  readonly size: number;

  constructor(
    name: string,
    private readonly bytes: Uint8Array,
  ) {
    this.name = name;
    this.size = bytes.byteLength;
  }

  async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) throw abortError();
    const start = Math.max(0, Math.min(offset, this.size));
    const end = Math.max(start, Math.min(start + length, this.size));
    return this.bytes.subarray(start, end);
  }

  readSync(offset: number, target: Uint8Array): number {
    if (offset < 0 || offset >= this.size || target.byteLength === 0) return 0;
    const count = Math.min(target.byteLength, this.size - offset);
    target.set(this.bytes.subarray(offset, offset + count));
    return count;
  }

  close(): void {
    // Nothing to release for in-memory buffers.
  }
}

/** Lazy read-only `File` over a disk path: a real Blob, so `slice()` reads only the bytes asked for. */
export async function openDiskFile(filePath: string, name: string, lastModified = 0): Promise<File> {
  return new File([await openAsBlob(filePath)], name, { lastModified });
}
