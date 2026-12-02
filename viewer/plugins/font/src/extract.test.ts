// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type BinarySource, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";

const EXAMPLES = resolve(import.meta.dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function createContext(filePath: string, name: string) {
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("font ./extract compliance", () => {
  it("passes extractor compliance on TTF, OTF, WOFF, and WOFF2 fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "Abel-Regular.ttf",
        filePath: resolve(EXAMPLES, "Abel-Regular.ttf"),
        invalidBytes: new TextEncoder().encode("not a font file"),
        targetId: "tables",
        filter: "head",
        smallMaxBytes: 180,
      },
      {
        name: "SourceSans3-Regular.otf",
        filePath: resolve(EXAMPLES, "SourceSans3-Regular.otf"),
        targetId: "overview",
        filter: "Source",
        smallMaxBytes: 200,
      },
      {
        name: "Abel-Regular.woff",
        filePath: resolve(EXAMPLES, "Abel-Regular.woff"),
        targetId: "unicode-ranges",
        filter: "Latin",
        smallMaxBytes: 160,
      },
      {
        name: "Abel-Regular.woff2",
        filePath: resolve(EXAMPLES, "Abel-Regular.woff2"),
        targetId: "tables",
        filter: "cmap",
        smallMaxBytes: 160,
      },
    ]);
  });

  it("extracts font metadata, metrics, Unicode ranges, and per-table details", async () => {
    const context = createContext(resolve(EXAMPLES, "Abel-Regular.ttf"), "Abel-Regular.ttf");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.family).toBe("Abel");
    expect(inspected.metadata.glyphs).toBeGreaterThan(0);
    expect(inspected.metadata.unitsPerEm).toBeGreaterThan(0);
    expect(inspected.metadata.unicodeRangeCount).toBeGreaterThan(0);
    expect(inspected.targets.some((t) => t.id === "unicode-ranges")).toBe(true);
    expect(inspected.targets.some((t) => t.id === "table:head")).toBe(true);

    const headTable = await extractor.read(context, { target: "table:head", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(headTable.content).toContain("Units Per Em");
  });

  it("reads >64 MiB CJK-sized fonts via bounded range reads without loading the whole file", async () => {
    const base = new Uint8Array(readFileSync(resolve(EXAMPLES, "Abel-Regular.ttf")));
    const virtualSize = 100 * 1024 * 1024;
    let totalBytesRead = 0;
    let maxSingleRead = 0;
    const source: BinarySource = {
      name: "LargeCJK.ttf",
      size: virtualSize,
      async read(offset, length) {
        totalBytesRead += length;
        maxSingleRead = Math.max(maxSingleRead, length);
        const out = new Uint8Array(length);
        if (offset < base.byteLength) {
          out.set(base.subarray(offset, Math.min(base.byteLength, offset + length)));
        }
        return out;
      },
      readSync(offset, target) {
        if (offset >= base.byteLength) return 0;
        const slice = base.subarray(offset, Math.min(base.byteLength, offset + target.byteLength));
        target.set(slice);
        return slice.byteLength;
      },
    };
    const file = new File([base], "LargeCJK.ttf");
    Object.defineProperty(file, "size", { value: virtualSize });

    const inspected = await extractor.inspect({
      source,
      file,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    });
    expect(inspected.metadata.family).toBe("Abel");
    expect(inspected.metadata.glyphs).toBe(259);
    expect(inspected.metadata.sizeBytes).toBe(virtualSize);
    expect(maxSingleRead).toBeLessThanOrEqual(64 * 1024);
    expect(totalBytesRead).toBeLessThanOrEqual(128 * 1024);
  });

  it("rejects WOFF deflate bombs with resource-limit", async () => {
    const compressed = new Uint8Array(deflateSync(new Uint8Array(4 * 1024 * 1024)));
    const directoryEnd = 44 + 4 * 20;
    const totalSize = directoryEnd + compressed.byteLength;
    const bytes = new Uint8Array(totalSize);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x774f4646);
    view.setUint32(4, 0x00010000);
    view.setUint32(8, totalSize);
    view.setUint16(12, 4);
    ["cmap", "head", "maxp", "name"].forEach((tag, index) => {
      const rec = 44 + index * 20;
      for (let i = 0; i < 4; i += 1) bytes[rec + i] = tag.charCodeAt(i);
      if (tag === "name") {
        view.setUint32(rec + 4, directoryEnd);
        view.setUint32(rec + 8, compressed.byteLength);
        view.setUint32(rec + 12, compressed.byteLength + 64);
      }
    });
    bytes.set(compressed, directoryEnd);

    await expect(
      extractor.inspect({
        source: createBufferBinarySource(bytes, "bomb.woff"),
        file: new File([bytes], "bomb.woff"),
        vendor: NOOP_VENDOR,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "resource-limit" });
  });
});
