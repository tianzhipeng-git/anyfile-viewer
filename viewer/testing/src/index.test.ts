import { AgentError, readBlob, type StructuredExtractor } from "@anyfile/viewer-protocol";
import { describe, expect, it } from "vitest";

import {
  assertExtractorCompliance,
  assertProbeBoundedReads,
  assertReadsWithin,
  createBufferBinarySource,
  createIoTracker,
  createOversizedVirtualInputs,
  createTrackedFile,
  createViewerTestContext,
  expectPreviewReported,
  instrumentBinarySource,
  instrumentFile,
  integerBytes,
  IoComplianceError,
  signedVarint,
  truncated,
  unsignedVarint,
} from "./index";

describe("binary fixture helpers", () => {
  it("encodes integers and signed or unsigned varints", () => {
    expect(integerBytes(0x1234, 2, "big")).toEqual(Uint8Array.of(0x12, 0x34));
    expect(integerBytes(0x1234, 2, "little")).toEqual(Uint8Array.of(0x34, 0x12));
    expect(unsignedVarint(624485)).toEqual(Uint8Array.of(0xe5, 0x8e, 0x26));
    expect(signedVarint(-123456)).toEqual(Uint8Array.of(0xc0, 0xbb, 0x78));
  });

  it("tracks and validates file slice reads", async () => {
    const { file, reads } = createTrackedFile(Uint8Array.of(1, 2, 3, 4), "sample.bin");
    await file.slice(1, 3).arrayBuffer();
    expect(() => assertReadsWithin(reads, [{ start: 1, end: 3 }])).not.toThrow();
    expect(() => assertReadsWithin(reads, [{ start: 0, end: 1 }])).toThrow(/Unexpected fixture read/);
  });

  it("copies only the visible bytes of a pooled Buffer view into the file", async () => {
    const slab = Buffer.allocUnsafe(64);
    slab.fill(0xff);
    const view = slab.subarray(8, 11);
    view.set([1, 2, 3]);
    const { file } = createTrackedFile(view, "sample.bin");
    expect(file.size).toBe(3);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("creates strict truncated copies", () => {
    expect(truncated(Uint8Array.of(1, 2, 3), 2)).toEqual(Uint8Array.of(1, 2));
    expect(() => truncated(Uint8Array.of(1), 1)).toThrow(RangeError);
  });

  it("records preview signals and validates the expected kind", () => {
    const test = createViewerTestContext(new File([], "sample.bin"));
    test.context.reportPreview?.({ outcome: "success", kind: "structure" });
    expect(() => expectPreviewReported(test, ["structure"])).not.toThrow();
    expect(() => expectPreviewReported(test, ["static"])).toThrow(/structure/);
    test.context.reportPreview?.({ outcome: "success", kind: "static" });
    expect(() => expectPreviewReported(test, ["structure"])).toThrow(/exactly one/);
    test.cleanup();
    expect(test.previews).toHaveLength(2);
  });
});

function createMinimalExtractor(
  inspectImpl: StructuredExtractor["inspect"],
): StructuredExtractor {
  return {
    inspect: inspectImpl,
    async read(context, params) {
      if (context.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (params.target && params.target !== "main") {
        throw new AgentError("target-not-found", `Unknown target ${params.target}`);
      }
      if (params.cursor) {
        throw new AgentError("target-not-found", `Invalid cursor ${params.cursor}`);
      }
      return { content: "ok", contentType: "text", truncated: false };
    },
  };
}

describe("I/O compliance instrumentation", () => {
  it("tracks maxSingleReadBytes and totalBytesRead across BinarySource and File", async () => {
    const tracker = createIoTracker();
    const bytes = new Uint8Array(100).fill(7);
    const source = instrumentBinarySource(createBufferBinarySource(bytes, "sample.bin"), tracker);
    const file = instrumentFile(new File([bytes], "sample.bin"), tracker);

    await source.read(0, 10);
    source.readSync(10, new Uint8Array(25));
    await file.slice(0, 40).arrayBuffer();
    await file.slice(0, 15).text();
    await file.slice(0, 5).bytes();

    const stats = tracker.stats();
    expect(stats.readCount).toBe(5);
    expect(stats.maxSingleReadBytes).toBe(40);
    expect(stats.totalBytesRead).toBe(95);
    expect(stats.fullFileReads).toBe(0);
  });

  it("verifies probe() bounded slices and rejects oversized or full-file reads", async () => {
    const header = new TextEncoder().encode("MAGIC_HEADER");
    const ok = await assertProbeBoundedReads(
      async ({ file, signal }) => {
        const head = await readBlob(file.slice(0, 16), signal);
        return head[0] === 0x4d ? 4 : 0;
      },
      "huge.bin",
      { seedBytes: header },
    );
    expect(ok.supportLevel).toBe(4);
    expect(ok.stats.maxSingleReadBytes).toBe(16);

    await expect(
      assertProbeBoundedReads(
        async ({ file }) => {
          await file.slice(0, 2 * 1024 * 1024).arrayBuffer();
          return 1;
        },
        "huge.bin",
      ),
    ).rejects.toThrow(IoComplianceError);

    await expect(
      assertProbeBoundedReads(
        async ({ file, signal }) => {
          await readBlob(file, signal);
          return 1;
        },
        "huge.bin",
      ),
    ).rejects.toThrow(IoComplianceError);
  });

  it("enforces the 512 MiB oversized-file guard in assertExtractorCompliance", async () => {
    const guardedExtractor = createMinimalExtractor(async (context) => {
      if (context.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (context.source.size > 16 * 1024 * 1024) {
        throw new AgentError("resource-limit", "File exceeds 16 MiB limit.");
      }
      await context.source.read(0, context.source.size, context.signal);
      return { metadata: { size: context.source.size }, targets: [{ id: "main", title: "Main" }] };
    });

    await expect(
      assertExtractorCompliance(guardedExtractor, [
        { name: "small.txt", bytes: new TextEncoder().encode("hello") },
      ]),
    ).resolves.toBeUndefined();

    const unguardedExtractor = createMinimalExtractor(async (context) => {
      if (context.signal.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        await readBlob(context.file, context.signal);
      } catch (cause) {
        throw new AgentError("invalid-file", "Wrapped read failure", { cause });
      }
      return { metadata: {}, targets: [{ id: "main", title: "Main" }] };
    });

    await expect(
      assertExtractorCompliance(unguardedExtractor, [
        { name: "small.txt", bytes: new TextEncoder().encode("hello") },
      ]),
    ).rejects.toThrow(/oversized-file \(512 MiB\) guard failed/);

    await expect(
      assertExtractorCompliance(unguardedExtractor, [
        { name: "small.txt", bytes: new TextEncoder().encode("hello"), oversizedGuardSkipReason: "   " },
      ]),
    ).rejects.toThrow(/oversized-file \(512 MiB\) guard failed/);

    await expect(
      assertExtractorCompliance(unguardedExtractor, [
        {
          name: "small.txt",
          bytes: new TextEncoder().encode("hello"),
          oversizedGuardSkipReason: "Tracked in ROADMAP",
        },
      ]),
    ).resolves.toBeUndefined();
  });

  it("verifies optional largeSource + ioBudget in assertExtractorCompliance", async () => {
    const streamingExtractor = createMinimalExtractor(async (context) => {
      if (context.signal.aborted) throw new DOMException("Aborted", "AbortError");
      await context.source.read(0, 64, context.signal);
      return { metadata: { size: context.source.size }, targets: [{ id: "main", title: "Main" }] };
    });

    const largeFactory = () =>
      createOversizedVirtualInputs("stream.bin", { virtualSize: 64 * 1024 * 1024 }).source;

    await expect(
      assertExtractorCompliance(streamingExtractor, [
        {
          name: "stream.bin",
          bytes: new Uint8Array(128),
          largeSource: largeFactory,
          ioBudget: { maxSingleReadBytes: 4096, maxTotalBytesRead: 4096 },
        },
      ]),
    ).resolves.toBeUndefined();

    await expect(
      assertExtractorCompliance(streamingExtractor, [
        {
          name: "stream.bin",
          bytes: new Uint8Array(128),
          largeSource: largeFactory,
          ioBudget: { maxSingleReadBytes: 32 },
        },
      ]),
    ).rejects.toThrow(IoComplianceError);
  });
});
