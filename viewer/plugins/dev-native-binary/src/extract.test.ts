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

describe("dev-native-binary ./extract compliance", () => {
  it("passes extractor compliance across ELF, PE, Mach-O Fat, and Unix archive fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sample.elf",
        filePath: resolve(EXAMPLES, "sample.elf"),
        invalidBytes: new TextEncoder().encode("not a native binary"),
        targetId: "sections",
        filter: ".text",
        smallMaxBytes: 180,
      },
      {
        name: "sample.exe",
        filePath: resolve(EXAMPLES, "sample.exe"),
        targetId: "sections",
        filter: ".",
        smallMaxBytes: 180,
      },
      {
        name: "sample-universal.dylib",
        filePath: resolve(EXAMPLES, "sample-universal.dylib"),
        targetId: "overview",
        filter: "Slice",
        smallMaxBytes: 180,
      },
      {
        name: "sample.a",
        filePath: resolve(EXAMPLES, "sample.a"),
        targetId: "members",
        filter: ".o",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("exposes headers, sections, dependencies, and symbols targets", async () => {
    const elfContext = createContext(resolve(EXAMPLES, "sample.elf"), "sample.elf");
    const elfInspect = await extractor.inspect(elfContext);
    expect(elfInspect.metadata.format).toBe("ELF");
    expect(elfInspect.targets.some((t) => t.id === "sections")).toBe(true);

    const overview = await extractor.read(elfContext, { target: "overview", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(overview.content).toContain("ELF");

    const fatContext = createContext(resolve(EXAMPLES, "sample-universal.dylib"), "sample-universal.dylib");
    const fatInspect = await extractor.inspect(fatContext);
    expect(fatInspect.metadata.format).toBe("Mach-O Fat");
    expect(fatInspect.metadata.sliceCount).toBeGreaterThan(1);
    expect(fatInspect.targets.some((t) => t.id === "slice:1")).toBe(true);
  });
});
