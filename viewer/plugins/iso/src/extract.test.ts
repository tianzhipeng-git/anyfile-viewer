// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };
const bytesOf = (name: string) => new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
const fixture = (name: string, extra: object = {}) => ({ name, filePath: resolve(EXAMPLES, name), ...extra });

function context(name: string, bytes = bytesOf(name)): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ISO 9660 ./extract", () => {
  it("passes extractor compliance on the real image", async () => {
    await assertExtractorCompliance(extractor, [
      fixture("sample.iso", { filter: "notes", smallMaxBytes: 120 }),
    ]);
  });

  it("reports volume metadata and file counts", async () => {
    const inspected = await extractor.inspect(context("sample.iso"));
    expect(inspected.metadata).toMatchObject({
      joliet: true,
      blockSize: 2048,
      fileCount: 3,
      directoryCount: 1,
    });
    expect(inspected.metadata.volumeLabel).toBeTruthy();
    expect(inspected.targets.map(({ id }) => id)).toEqual([
      "tree",
      "entry:DATA.BIN",
      "entry:README.TXT",
      "entry:subdir/NOTES.TXT",
    ]);
  });

  it("extracts a file's bytes via openEntry and enforces size/path guards", async () => {
    const readme = await extractor.openEntry!(context("sample.iso"), {
      entry: "entry:README.TXT",
      maxBytes: 1024 * 1024,
    });
    expect(readme.name).toBe("README.TXT");
    expect(new TextDecoder().decode(readme.bytes)).toBe("Hello from Anyfile ISO sample.\n");

    const bare = await extractor.openEntry!(context("sample.iso"), {
      entry: "subdir/NOTES.TXT",
      maxBytes: 1024 * 1024,
    });
    expect(bare.name).toBe("NOTES.TXT");
    expect(new TextDecoder().decode(bare.bytes)).toBe("Second file.\n");

    const binary = await extractor.openEntry!(context("sample.iso"), {
      entry: "entry:DATA.BIN",
      maxBytes: 1024 * 1024,
    });
    expect(binary.bytes.byteLength).toBe(13);

    await expect(
      extractor.openEntry!(context("sample.iso"), { entry: "entry:README.TXT", maxBytes: 4 }),
    ).rejects.toMatchObject({ code: "resource-limit" });

    await expect(
      extractor.openEntry!(context("sample.iso"), { entry: "missing.txt", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });

    await expect(
      extractor.openEntry!(context("sample.iso"), { entry: "subdir", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("renders a filterable directory listing", async () => {
    const all = await extractor.read(context("sample.iso"), { maxBytes: HARD_READ_MAX_BYTES });
    expect(all.content).toContain("`README.TXT`");
    expect(all.content).toContain("`subdir/NOTES.TXT`");
    expect(all.content).toContain("`subdir`");
    expect(all.content).toContain("directory");

    const filtered = await extractor.read(context("sample.iso"), { filter: "data.bin", maxBytes: HARD_READ_MAX_BYTES });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("`DATA.BIN`");
    expect(filtered.content).not.toContain("README.TXT");
  });

  it("rejects non-ISO input with invalid-file", async () => {
    const notIso = new TextEncoder().encode("not an image ".repeat(700));
    await expect(extractor.inspect(context("bad.iso", notIso))).rejects.toMatchObject({ code: "invalid-file" });
  });
});
