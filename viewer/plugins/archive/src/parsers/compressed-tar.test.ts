// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { createBzip2Stream } from "./bzip2-stream";
import { createXzStream } from "./xz-stream";
import { createZstdStream } from "./zstd-stream";

const EXAMPLES = resolve(process.cwd(), "examples");

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

describe("compressed TAR streaming decompressors", () => {
  it("decompresses bzip2, XZ, and Zstandard streams byte-for-byte identically to archive.tar", async () => {
    const expected = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.tar")));
    const signal = new AbortController().signal;

    const bz2File = new File([readFileSync(resolve(EXAMPLES, "archive.tar.bz2"))], "archive.tar.bz2");
    const xzFile = new File([readFileSync(resolve(EXAMPLES, "archive.tar.xz"))], "archive.tar.xz");
    const zstFile = new File([readFileSync(resolve(EXAMPLES, "archive.tar.zst"))], "archive.tar.zst");

    expect(await readAll(createBzip2Stream(bz2File, 1024 * 1024, signal))).toEqual(expected);
    expect(await readAll(createXzStream(xzFile, 1024 * 1024, signal))).toEqual(expected);
    expect(await readAll(createZstdStream(zstFile, 1024 * 1024, signal))).toEqual(expected);
  });

  it("supports concatenated multi-stream bzip2, XZ, and Zstandard streams", async () => {
    const expectedSingle = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.tar")));
    const expectedDouble = new Uint8Array(expectedSingle.length * 2);
    expectedDouble.set(expectedSingle, 0);
    expectedDouble.set(expectedSingle, expectedSingle.length);
    const signal = new AbortController().signal;

    for (const [fileName, createStream] of [
      ["archive.tar.bz2", createBzip2Stream],
      ["archive.tar.xz", createXzStream],
      ["archive.tar.zst", createZstdStream],
    ] as const) {
      const raw = new Uint8Array(readFileSync(resolve(EXAMPLES, fileName)));
      const doubled = new Uint8Array(raw.length * 2);
      doubled.set(raw, 0);
      doubled.set(raw, raw.length);
      const out = await readAll(createStream(new File([doubled], fileName), 1024 * 1024, signal));
      expect(out).toEqual(expectedDouble);
    }
  });

  it("enforces maximumBytes resource limits during streaming decompression", async () => {
    const signal = new AbortController().signal;
    for (const [fileName, createStream] of [
      ["archive.tar.bz2", createBzip2Stream],
      ["archive.tar.xz", createXzStream],
      ["archive.tar.zst", createZstdStream],
    ] as const) {
      const file = new File([readFileSync(resolve(EXAMPLES, fileName))], fileName);
      await expect(readAll(createStream(file, 100, signal))).rejects.toMatchObject({ code: "resource-limit" });
    }
  });

  it("rejects corrupted bzip2 and XZ CRC checksums", async () => {
    const signal = new AbortController().signal;

    const bz2 = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.tar.bz2")));
    bz2[bz2.length - 1] ^= 0xff;
    await expect(readAll(createBzip2Stream(new File([bz2], "bad.tar.bz2"), 1024 * 1024, signal)))
      .rejects.toMatchObject({ code: "invalid-file" });

    const xz = new Uint8Array(readFileSync(resolve(EXAMPLES, "archive.tar.xz")));
    // Flip a byte inside the CRC64 check just before the Index + Footer.
    xz[xz.length - 30] ^= 0xff;
    await expect(readAll(createXzStream(new File([xz], "bad.tar.xz"), 1024 * 1024, signal)))
      .rejects.toMatchObject({ code: "invalid-file" });
  });
});
