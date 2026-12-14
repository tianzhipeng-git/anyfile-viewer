// @vitest-environment node
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { readFileSync } from "node:fs";
import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const EPS_PATH = resolve(EXAMPLES, "shenhe.eps");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function contextFor(bytes: Uint8Array, filePath?: string) {
  return {
    source: createBufferBinarySource(bytes, "shenhe.eps", filePath),
    file: new File([new Uint8Array(bytes)], "shenhe.eps"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("postscript ./extract compliance", () => {
  it("passes extractor compliance on the real EPS fixture", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "shenhe.eps",
        filePath: EPS_PATH,
        invalidBytes: new TextEncoder().encode("not a postscript file"),
        filter: "BoundingBox",
        smallMaxBytes: 40,
      },
    ]);
  });

  it("reports DSC metadata, page count and bounding box", async () => {
    const bytes = new Uint8Array(readFileSync(EPS_PATH));
    const context = contextFor(bytes, EPS_PATH);
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.container).toBe("PostScript");
    expect(inspected.metadata.pageCount).toBe(1);
    expect(inspected.metadata.boundingBox).toEqual([0, -1, 820, 810]);
    expect(inspected.metadata.width).toBe(820);
    expect(inspected.metadata.height).toBe(811);
    const ids = inspected.targets.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["metadata", "text", "source"]));

    const read = await extractor.read(context, { target: "metadata", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(read.contentType).toBe("json");
    expect(read.content).toContain("BoundingBox");
  });

  it("rejects non-PostScript input with invalid-file", async () => {
    const context = contextFor(new TextEncoder().encode("plain text, not postscript"));
    await expect(extractor.inspect(context)).rejects.toMatchObject({
      code: "invalid-file",
    } satisfies Partial<AgentError>);
  });

  it("streams --target source with bounded reads instead of reading the entire file", async () => {
    // 512 KiB synthetic PostScript source.
    const line = "100 200 moveto (hello world) show\n";
    const body = `%!PS-Adobe-3.0\n%%Pages: 1\n${line.repeat(16_000)}%%EOF\n`;
    const bytes = new TextEncoder().encode(body);
    const baseSource = createBufferBinarySource(bytes, "large.ps");
    let totalBytesRead = 0;
    const trackedSource = {
      ...baseSource,
      async read(offset: number, length: number, signal: AbortSignal) {
        const chunk = await baseSource.read(offset, length, signal);
        totalBytesRead += chunk.byteLength;
        return chunk;
      },
    };
    const context = {
      source: trackedSource,
      file: new File([bytes], "large.ps"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const page1 = await extractor.read(context, { target: "source", maxBytes: 120 });
    expect(page1.truncated).toBe(true);
    expect(page1.nextCursor).toMatch(/^offset:\d+$/);
    expect(page1.content).toContain("%!PS-Adobe-3.0");
    // Must read only a small initial window, far below the 512 KiB file size.
    expect(totalBytesRead).toBeLessThan(16 * 1024);

    const page2 = await extractor.read(context, {
      target: "source",
      cursor: page1.nextCursor,
      maxBytes: 120,
    });
    expect(page2.content.length).toBeGreaterThan(0);
    expect(page2.content).not.toBe(page1.content);
    expect(totalBytesRead).toBeLessThan(32 * 1024);
  });
});
