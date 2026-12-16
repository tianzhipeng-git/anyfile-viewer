// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_NOTEBOOK_BYTES } from "./parser";

const SAMPLE = resolve(process.cwd(), "examples/demo.ipynb");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function context(bytes: Uint8Array = new Uint8Array(readFileSync(SAMPLE))): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, "demo.ipynb"),
    file: new File([new Uint8Array(bytes)], "demo.ipynb"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function notebookBytes(cells: unknown[]): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells }));
}

describe("jupyter notebook ./extract", () => {
  it("passes extractor compliance on the sample notebook", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "demo.ipynb", filePath: SAMPLE, invalidBytes: new TextEncoder().encode("{\"nbformat\":4}"), filter: "code", smallMaxBytes: 300 },
      { name: "demo.ipynb", filePath: SAMPLE, targetId: "cell:2", filter: "print", smallMaxBytes: 120 },
    ]);
  });

  it("summarizes notebook metadata and lists cells", async () => {
    const inspected = await extractor.inspect(context());
    expect(inspected.metadata).toMatchObject({
      nbformat: 4,
      nbformatMinor: 5,
      kernel: "python3",
      language: "python",
      cellCount: 3,
      codeCellCount: 2,
      markdownCellCount: 1,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["cells", "cell:1", "cell:2", "cell:3"]);
    const table = await extractor.read(context(), { filter: "code", maxBytes: HARD_READ_MAX_BYTES });
    expect(table.content).toContain("| # | Type |");
    expect(table.content).toContain("print");
  });

  it("shows source and outputs of a cell, replacing images with a size placeholder", async () => {
    const detail = await extractor.read(context(), { target: "cell:3", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("plot_preview()");
    expect(detail.content).toContain("PNG image");
    expect(detail.content).not.toContain("iVBORw0KGgo=");
    expect(detail.content).toContain("ZeroDivisionError: division by zero");
  });

  it("bounds cell targets for large notebooks", async () => {
    const bytes = notebookBytes(Array.from({ length: 250 }, (_, index) => ({
      cell_type: "code", source: `x = ${index}`, metadata: {}, outputs: [],
    })));
    const inspected = await extractor.inspect(context(bytes));
    expect(inspected.targets).toHaveLength(201);
    expect(inspected.targetsTruncated).toBe(true);
  });

  it("rejects notebooks larger than 128 MiB before reading", async () => {
    const oversizedContext: ExtractContext = {
      source: {
        name: "huge.ipynb",
        size: MAX_NOTEBOOK_BYTES + 1,
        read: async () => { throw new Error("should not read"); },
        readSync: () => { throw new Error("should not read"); },
      },
      file: { name: "huge.ipynb", size: MAX_NOTEBOOK_BYTES + 1 } as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversizedContext)).rejects.toMatchObject({ code: "resource-limit" });
    await expect(extractor.read(oversizedContext, { maxBytes: HARD_READ_MAX_BYTES })).rejects.toMatchObject({ code: "resource-limit" });
  });
});
