// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";
import { MAX_PLIST_BYTES } from "./parse";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

describe("plist ./extract compliance", () => {
  it("passes extractor compliance on binary and XML plist fixtures", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "app-config.binary.plist",
        filePath: resolve(EXAMPLES, "app-config.binary.plist"),
        invalidBytes: new TextEncoder().encode("not a plist"),
        filter: "a",
        smallMaxBytes: 120,
      },
      {
        name: "app-config.xml.plist",
        filePath: resolve(EXAMPLES, "app-config.xml.plist"),
        smallMaxBytes: 160,
      },
    ]);
  });

  it("maps malformed percent-encoded key targets to target-not-found", async () => {
    const filePath = resolve(EXAMPLES, "app-config.binary.plist");
    const bytes = new Uint8Array(readFileSync(filePath));
    const context = {
      source: createBufferBinarySource(bytes, "app-config.binary.plist", filePath),
      file: new File([bytes], "app-config.binary.plist"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(
      extractor.read(context, { target: "key:%E0%A4%A", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });

  it("rejects oversized plists before reading with resource-limit", async () => {
    const slice = vi.fn();
    const arrayBuffer = vi.fn();
    const oversized = { name: "huge.plist", size: MAX_PLIST_BYTES + 1, slice, arrayBuffer } as unknown as File;
    const context = {
      source: createBufferBinarySource(new Uint8Array(), "huge.plist"),
      file: oversized,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(context)).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("16 MiB"),
    } satisfies Partial<AgentError>);
    await expect(
      extractor.read(context, { target: "root", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("16 MiB"),
    } satisfies Partial<AgentError>);
    expect(slice).not.toHaveBeenCalled();
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});
