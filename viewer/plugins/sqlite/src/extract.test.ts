// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

describe("sqlite ./extract compliance", () => {
  it("passes extractor compliance and read-only SQL protection on real SQLite fixture", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "sample.sqlite",
        filePath: resolve(EXAMPLES, "sample.sqlite"),
        invalidBytes: new TextEncoder().encode("not a sqlite database"),
        sampleQuery: "SELECT id, name, role FROM users ORDER BY id",
        writeQuery: "DELETE FROM users",
        targetId: "table:users",
        unsupportedFilterTargetId: "schema",
        filter: "a",
        smallMaxBytes: 160,
      },
    ]);
  });

  it("preserves duplicate column names, handles SQL comments safely, and enforces read-only PRAGMA allowlist", async () => {
    const filePath = resolve(EXAMPLES, "sample.sqlite");
    const bytes = new Uint8Array(readFileSync(filePath));
    const context = {
      source: createBufferBinarySource(bytes, "sample.sqlite", filePath),
      file: new File([bytes], "sample.sqlite"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const dupCols = await extractor.query!(context, {
      sql: "SELECT 1 AS id, 2 AS id -- comment with ' quote and ; semicolon",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(dupCols.content).toContain("| 1 | 2 |");

    const pragmaInfo = await extractor.query!(context, {
      sql: "PRAGMA table_info(users)",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(pragmaInfo.content).toContain("name");

    for (const blocked of [
      "PRAGMA journal_mode(WAL)",
      "PRAGMA user_version(99)",
      "SELECT 1 -- '\n; DROP TABLE users",
      "WITH x AS (SELECT 1) INSERT INTO users(name) VALUES('bad')",
    ]) {
      await expect(
        extractor.query!(context, { sql: blocked, maxBytes: DEFAULT_READ_MAX_BYTES }),
      ).rejects.toMatchObject({ code: "unsupported-capability" } satisfies Partial<AgentError>);
    }
  });

  it("validates the 100-byte header and reads in bounded chunks when filePath is absent", async () => {
    const filePath = resolve(EXAMPLES, "sample.sqlite");
    const bytes = new Uint8Array(readFileSync(filePath));
    const reads: Array<{ offset: number; length: number }> = [];
    const base = createBufferBinarySource(bytes, "sample.sqlite");
    const fallbackContext = {
      source: {
        ...base,
        filePath: undefined,
        read: (offset: number, length: number, signal?: AbortSignal) => {
          reads.push({ offset, length });
          return base.read(offset, length, signal);
        },
      },
      file: new File([bytes], "sample.sqlite"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const inspected = await extractor.inspect(fallbackContext);
    expect(inspected.metadata).toMatchObject({ tableCount: expect.any(Number) });
    expect(reads[0]).toEqual({ offset: 0, length: 100 });

    // Corrupted page size in header must be rejected before reading the body.
    const badHeader = bytes.slice(0, 100);
    badHeader[16] = 0;
    badHeader[17] = 0;
    const badReads: number[] = [];
    const badContext = {
      source: {
        name: "bad.sqlite",
        size: 10 * 1024 * 1024,
        async read(offset: number, length: number) {
          badReads.push(length);
          return badHeader.subarray(offset, offset + length);
        },
        readSync(offset: number, target: Uint8Array) {
          const slice = badHeader.subarray(offset, offset + target.byteLength);
          target.set(slice);
          return slice.byteLength;
        },
      },
      file: new File([badHeader], "bad.sqlite"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(badContext)).rejects.toMatchObject({ code: "invalid-file" });
    expect(badReads).toEqual([100]);

    // Valid header but oversized in-memory fallback must fail with resource-limit before reading body.
    const hugeReads: number[] = [];
    const hugeContext = {
      source: {
        name: "huge.sqlite",
        size: 128 * 1024 * 1024,
        async read(offset: number, length: number) {
          hugeReads.push(length);
          return bytes.subarray(offset, Math.min(offset + length, 100));
        },
        readSync(offset: number, target: Uint8Array) {
          const slice = bytes.subarray(offset, Math.min(offset + target.byteLength, 100));
          target.set(slice);
          return slice.byteLength;
        },
      },
      file: new File([bytes.subarray(0, 100)], "huge.sqlite"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(hugeContext)).rejects.toMatchObject({ code: "resource-limit" });
    expect(hugeReads).toEqual([100]);
  });
});
