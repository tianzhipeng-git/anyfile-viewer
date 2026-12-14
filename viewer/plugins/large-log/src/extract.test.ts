// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const LOG_SAMPLE = resolve(process.cwd(), "examples/app-server.log");
const JSONL_SAMPLE = resolve(process.cwd(), "examples/events.jsonl");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function contextFor(filePath: string, name: string): ExtractContext {
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("large-log ./extract", () => {
  it("passes extractor compliance on real .log and .jsonl samples", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "app-server.log",
        filePath: LOG_SAMPLE,
        invalidBytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
        filter: "ERROR",
        smallMaxBytes: 1200,
      },
      {
        name: "events.jsonl",
        filePath: JSONL_SAMPLE,
        targetId: "tail",
        invalidBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]),
        smallMaxBytes: 1200,
      },
    ]);
  });

  it("inspects log & jsonl metadata and reads head, tail, and regex-filtered lines", async () => {
    const logCtx = contextFor(LOG_SAMPLE, "app-server.log");
    const inspectedLog = await extractor.inspect(logCtx);
    expect(inspectedLog.metadata).toMatchObject({ mode: "log" });
    expect(inspectedLog.targets.map((t) => t.id)).toEqual(["lines", "head", "tail"]);

    const filtered = await extractor.read(logCtx, {
      target: "lines",
      filter: "/req-1002.*timeout/i",
      maxBytes: HARD_READ_MAX_BYTES,
    });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("upstream timeout");
    expect(filtered.content).not.toContain("Respawned worker-3");

    const tail = await extractor.read(logCtx, { target: "tail", maxBytes: HARD_READ_MAX_BYTES });
    expect(tail.content).toContain("Respawned worker-3");

    const jsonlCtx = contextFor(JSONL_SAMPLE, "events.jsonl");
    const inspectedJsonl = await extractor.inspect(jsonlCtx);
    expect(inspectedJsonl.metadata).toMatchObject({ mode: "jsonl" });
    expect(inspectedJsonl.metadata.sampleKeys).toContain("latencyMs");
  });
});
