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

describe("minidump ./extract compliance", () => {
  it("passes extractor compliance on the real crash dump", async () => {
    await assertExtractorCompliance(extractor, [{
      name: "windows-x86-crash.dmp",
      filePath: resolve(EXAMPLES, "windows-x86-crash.dmp"),
      invalidBytes: new TextEncoder().encode("not a crash dump"),
      targetId: "modules",
      filter: "system32",
      smallMaxBytes: 200,
    }]);
  });

  it("reports crash metadata and per-target tables", async () => {
    const context = createContext(resolve(EXAMPLES, "windows-x86-crash.dmp"), "windows-x86-crash.dmp");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({
      format: "Minidump",
      architecture: "x86",
      exceptionCode: "0xc0000005",
      exceptionName: "ACCESS_VIOLATION",
      threadCount: 2,
      moduleCount: 13,
      memoryRangeCount: 3,
    });
    expect(inspected.targets.map((target) => target.id))
      .toEqual(["overview", "exception", "threads", "modules", "memory", "streams"]);

    const overview = await extractor.read(context, { target: "overview", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(overview.content).toContain("Minidump: Windows NT 5.1");
    expect(overview.content).toContain("ACCESS_VIOLATION");
    expect(overview.content).toContain("Process ID");

    const threads = await extractor.read(context, { target: "threads", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(threads.content).toContain("3060");
    expect(threads.content).toContain("0x0012f31c");

    const exception = await extractor.read(context, { target: "exception", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(exception.content).toContain("Faulting Thread");
    expect(exception.content).toContain("0x0040429e");
  });
});
