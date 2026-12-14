import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { LARGE_FILE_AUTO_ROUTE_BYTES, PROBE_BYTES, probeLargeLog } from "./probe";

const LOG_SAMPLE = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/app-server.log")));
const JSONL_SAMPLE = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/events.jsonl")));

function createVirtualLargeFile(name: string, size: number, head: Uint8Array): File {
  return {
    name,
    size,
    type: "text/plain",
    slice(start = 0, end = size) {
      const clampedStart = Math.max(0, Math.min(start, head.byteLength));
      const clampedEnd = Math.max(clampedStart, Math.min(end, head.byteLength));
      return new Blob([head.slice(clampedStart, clampedEnd)]);
    },
  } as unknown as File;
}

describe("probeLargeLog", () => {
  it("returns level 4 for dedicated log extensions of any size with bounded reads", async () => {
    const tracked = createTrackedFile(LOG_SAMPLE, "app-server.log");
    const level = await probeLargeLog({ file: tracked.file, signal: new AbortController().signal });
    expect(level).toBe(4);
    assertReadsWithin(tracked.reads, [{ start: 0, end: PROBE_BYTES }]);
  });

  it("returns level 2 for small shared formats and promotes to level 4 at >= 16 MiB", async () => {
    const signal = new AbortController().signal;
    const csvHead = new TextEncoder().encode("id,level,message\n1,INFO,ok\n");

    const smallCsv = await probeLargeLog({ file: new File([csvHead], "small.csv"), signal });
    expect(smallCsv).toBe(2);

    const smallJsonl = await probeLargeLog({ file: new File([JSONL_SAMPLE], "events.jsonl"), signal });
    expect(smallJsonl).toBe(2);

    const smallTxt = await probeLargeLog({ file: new File([LOG_SAMPLE], "notes.txt"), signal });
    expect(smallTxt).toBe(2);

    // Virtual 2 GiB files promote automatically to level 4 without reading beyond PROBE_BYTES.
    const twoGiB = 2 * 1024 * 1024 * 1024;
    for (const [name, head] of [
      ["huge.csv", csvHead],
      ["huge.tsv", new TextEncoder().encode("a\tb\n1\t2\n")],
      ["huge.jsonl", JSONL_SAMPLE],
      ["huge.ndjson", JSONL_SAMPLE],
      ["huge.txt", LOG_SAMPLE],
    ] as const) {
      const hugeFile = createVirtualLargeFile(name, twoGiB, head);
      expect(await probeLargeLog({ file: hugeFile, signal })).toBe(4);
    }

    const thresholdFile = createVirtualLargeFile("edge.csv", LARGE_FILE_AUTO_ROUTE_BYTES, csvHead);
    expect(await probeLargeLog({ file: thresholdFile, signal })).toBe(4);
  });

  it("rejects binary disguised files and unsupported extensions", async () => {
    const signal = new AbortController().signal;
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
    expect(await probeLargeLog({ file: new File([binary], "disguised.log"), signal })).toBe(0);
    expect(await probeLargeLog({ file: new File([LOG_SAMPLE], "image.png"), signal })).toBe(0);
  });

  it("honors abort signals", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      probeLargeLog({ file: new File([LOG_SAMPLE], "app.log"), signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
