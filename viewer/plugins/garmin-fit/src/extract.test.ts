// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import { describe, expect, it } from "vitest";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const SAMPLE = resolve(EXAMPLES, "running-45min.fit");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function contextFor(name: string) {
  const bytes = new Uint8Array(readFileSync(resolve(EXAMPLES, name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("garmin-fit ./extract", () => {
  it("passes extractor compliance on the real sample", async () => {
    await assertExtractorCompliance(extractor, [{
      name: "running-45min.fit",
      filePath: SAMPLE,
      targetId: "records",
      smallMaxBytes: 4096,
      filter: "2025-12-21",
      invalidBytes: new Uint8Array(readFileSync(SAMPLE)).slice(0, 400),
    }]);
  });

  it("summarizes the activity and pages records, laps and messages", async () => {
    const context = contextFor("running-45min.fit");
    const inspected = await extractor.inspect(context);
    expect(inspected.metadata).toMatchObject({
      format: "fit",
      fileType: "activity",
      manufacturer: "garmin",
      product: "Forerunner 255",
      serialNumber: "3417820934",
      created: "2025-12-21T06:51:20.000Z",
      sport: "running",
      startTime: "2025-12-21T06:53:20.000Z",
      elapsedSeconds: 2699,
      distanceMeters: 7454.52,
      averageHeartRate: 152,
      lapCount: 5,
      recordCount: 2700,
      integrityVerified: true,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["summary", "sessions", "laps", "records", "events", "devices", "messages"]);

    const summary = await extractor.read(context, { maxBytes: 48 * 1024 });
    expect(summary.content).toContain("| Sport | running |");
    expect(summary.content).toContain("| Distance (m) | 7454.5 |");
    expect(summary.content).toContain("| Records | 2700 |");

    const laps: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await extractor.read(context, { target: "laps", cursor, maxBytes: 300 });
      laps.push(...page.content.split("\n")
        .filter((line) => line.startsWith("| ") && !line.startsWith("| ---"))
        .slice(1)
        .map((line) => line.split(" | ")[0].slice(2)));
      cursor = page.nextCursor;
    } while (cursor);
    expect(laps).toEqual(["1", "2", "3", "4", "5"]);

    const messages = await extractor.read(context, { target: "messages", maxBytes: 48 * 1024 });
    expect(messages.content).toContain("| record | 2700 |");
    expect(messages.content).toContain("| session | 1 |");

    const events = await extractor.read(context, { target: "events", maxBytes: 48 * 1024 });
    expect(events.content).toContain("timer");
    expect(events.content).toContain("start");
  });
});
