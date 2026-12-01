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

describe("dev-wasm ./extract compliance", () => {
  it("passes extractor compliance on sample.wasm", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sample.wasm",
        filePath: resolve(EXAMPLES, "sample.wasm"),
        invalidBytes: new TextEncoder().encode("not a wasm module"),
        targetId: "sections",
        filter: "export",
        smallMaxBytes: 150,
      },
    ]);
  });

  it("extracts sections, imports, exports, functions, and custom sections", async () => {
    const context = createContext(resolve(EXAMPLES, "sample.wasm"), "sample.wasm");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata.version).toBe(1);
    expect(inspected.metadata.importCount).toBe(1);
    expect(inspected.metadata.exportCount).toBe(2);
    expect(inspected.metadata.functionCount).toBe(1);
    expect(inspected.metadata.customSectionCount).toBe(1);

    const exportsRes = await extractor.read(context, { target: "exports", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(exportsRes.content).toContain("add");
    expect(exportsRes.content).toContain("memory");

    const importsRes = await extractor.read(context, { target: "imports", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(importsRes.content).toContain("env");
    expect(importsRes.content).toContain("log");

    const funcsRes = await extractor.read(context, { target: "functions", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(funcsRes.content).toContain("(i32, i32) -> (i32)");

    const customRes = await extractor.read(context, { target: "custom-sections", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(customRes.content).toContain("name");
  });
});
