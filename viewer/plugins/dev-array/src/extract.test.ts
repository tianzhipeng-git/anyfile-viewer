// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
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

describe("dev-array ./extract compliance", () => {
  it("passes extractor compliance on NPY, NPZ, and object NPY fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "matrix.npy",
        filePath: resolve(EXAMPLES, "matrix.npy"),
        invalidBytes: new TextEncoder().encode("not a numpy array"),
        filter: "0",
        smallMaxBytes: 120,
      },
      {
        name: "arrays.npz",
        filePath: resolve(EXAMPLES, "arrays.npz"),
        invalidBytes: new TextEncoder().encode("not a zip archive"),
        filter: "0",
        smallMaxBytes: 120,
      },
      {
        name: "objects.npy",
        filePath: resolve(EXAMPLES, "objects.npy"),
        smallMaxBytes: 120,
      },
    ]);
  });

  it("extracts shape, dtype, numeric stats for NPY and entries for NPZ", async () => {
    const npyContext = createContext(resolve(EXAMPLES, "matrix.npy"), "matrix.npy");
    const npyInspect = await extractor.inspect(npyContext);
    expect(npyInspect.metadata.container).toBe("npy");
    expect(Array.isArray(npyInspect.metadata.shape)).toBe(true);
    expect(npyInspect.metadata.stats).toBeTruthy();

    const npzContext = createContext(resolve(EXAMPLES, "arrays.npz"), "arrays.npz");
    const npzInspect = await extractor.inspect(npzContext);
    expect(npzInspect.metadata.container).toBe("npz");
    expect(npzInspect.targets.length).toBeGreaterThan(0);

    const objContext = createContext(resolve(EXAMPLES, "objects.npy"), "objects.npy");
    const objRead = await extractor.read(objContext, { maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(objRead.content).toContain("not deserialized");
  });
});
