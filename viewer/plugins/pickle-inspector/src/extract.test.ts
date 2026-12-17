// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_PICKLE_BYTES } from "./parser";

const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function path(name: string): string {
  return resolve(process.cwd(), "examples", name);
}

function context(name = "greeting.pkl"): ExtractContext {
  const bytes = new Uint8Array(readFileSync(path(name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([new Uint8Array(bytes)], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("pickle inspector ./extract", () => {
  it("passes extractor compliance on pickle and torch samples", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "greeting.pkl", filePath: path("greeting.pkl"), invalidBytes: new TextEncoder().encode("not a pickle"), targetId: "opcodes", filter: "name", smallMaxBytes: 120 },
      { name: "suspicious.pkl", filePath: path("suspicious.pkl"), targetId: "globals", filter: "system", smallMaxBytes: 120 },
      { name: "tensors.pt", filePath: path("tensors.pt"), targetId: "globals", filter: "_rebuild", smallMaxBytes: 120 },
      { name: "tensors.pt", filePath: path("tensors.pt"), targetId: "entries", filter: "data", smallMaxBytes: 120 },
    ]);
  });

  it("summarizes metadata and lists its targets", async () => {
    const greeting = await extractor.inspect(context());
    expect(greeting.metadata).toMatchObject({
      container: "pickle", protocol: 4, opcodeCount: 29, complete: true, scanTruncated: false,
      globalCount: 0, suspiciousCount: 0, tensorRebuildCount: 0,
    });
    expect(greeting.targets.map(({ id }) => id)).toEqual(["globals", "opcodes"]);

    const torch = await extractor.inspect(context("tensors.pt"));
    expect(torch.metadata).toMatchObject({
      container: "zip-checkpoint", protocol: 2, opcodeCount: 73, complete: true,
      globalCount: 3, uniqueGlobalCount: 3, suspiciousCount: 0, tensorRebuildCount: 1,
      archivePath: "tensors/data.pkl", archiveEntryCount: 6,
    });
    expect(torch.targets.map(({ id }) => id)).toEqual(["globals", "opcodes", "entries"]);

    const suspicious = await extractor.inspect(context("suspicious.pkl"));
    expect(suspicious.metadata).toMatchObject({ protocol: 4, opcodeCount: 25, suspiciousCount: 1 });
  });

  it("renders global references and opcodes with filtering", async () => {
    const suspicious = await extractor.read(context("suspicious.pkl"), { target: "globals", maxBytes: HARD_READ_MAX_BYTES });
    expect(suspicious.content).toContain("| Module | Name | Count | Suspicious |");
    expect(suspicious.content).toContain("| posix | system | 1 | yes |");

    const filtered = await extractor.read(context("suspicious.pkl"), { target: "globals", filter: "system", maxBytes: HARD_READ_MAX_BYTES });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("system");

    const opcodes = await extractor.read(context(), { target: "opcodes", maxBytes: HARD_READ_MAX_BYTES });
    expect(opcodes.content).toContain("| Offset | Opcode | Argument |");
    expect(opcodes.content).toContain("SHORT_BINUNICODE");
    expect(opcodes.content).toContain("Anyfile");
    expect(opcodes.content).toContain("STOP");
  });

  it("lists archive entries for a ZIP checkpoint", async () => {
    const entries = await extractor.read(context("tensors.pt"), { target: "entries", maxBytes: HARD_READ_MAX_BYTES });
    expect(entries.content).toContain("| Name | Size | Compressed |");
    expect(entries.content).toContain("tensors/data.pkl");
    expect(entries.content).toContain("tensors/data/0");
  });

  it("handles protocol 0 and protocol 5 samples", async () => {
    const legacy = await extractor.inspect(context("protocol0.pkl"));
    expect(legacy.metadata).toMatchObject({ protocol: 0, opcodeCount: 13, complete: true });
    const modern = await extractor.inspect(context("protocol5.pkl"));
    expect(modern.metadata).toMatchObject({ protocol: 5, opcodeCount: 30, complete: true });
    expect(modern.targets.map(({ id }) => id)).toEqual(["globals", "opcodes"]);
  });

  it("rejects invalid, unknown-target and oversized inputs", async () => {
    await expect(extractor.inspect(context("corrupt.pkl"))).rejects.toMatchObject({ code: "invalid-file" });
    await expect(extractor.inspect(context("truncated.pkl"))).rejects.toMatchObject({ code: "invalid-file" });
    await expect(extractor.read(context(), { target: "entries", maxBytes: HARD_READ_MAX_BYTES }))
      .rejects.toMatchObject({ code: "target-not-found" });
    await expect(extractor.read(context(), { target: "nope", maxBytes: HARD_READ_MAX_BYTES }))
      .rejects.toMatchObject({ code: "target-not-found" });

    const oversized: ExtractContext = {
      source: {
        name: "huge.pkl", size: MAX_PICKLE_BYTES + 1,
        read: async () => { throw new Error("should not read"); },
        readSync: () => { throw new Error("should not read"); },
      },
      file: { name: "huge.pkl", size: MAX_PICKLE_BYTES + 1, slice: () => ({ arrayBuffer: async () => Uint8Array.of(0x80, 0x04).buffer }) } as unknown as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversized)).rejects.toMatchObject({ code: "resource-limit" });
  });
});
