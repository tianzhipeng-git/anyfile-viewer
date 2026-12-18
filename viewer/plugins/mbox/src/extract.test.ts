// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_ARCHIVE_BYTES } from "./parse";

const SAMPLE = resolve(process.cwd(), "examples/mailbox.mbox");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function context(bytes: Uint8Array = new Uint8Array(readFileSync(SAMPLE))): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, "mailbox.mbox", SAMPLE),
    file: new File([new Uint8Array(bytes)], "mailbox.mbox"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("mbox ./extract", () => {
  it("passes extractor compliance on the sample archive", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "mailbox.mbox", filePath: SAMPLE, invalidBytes: new TextEncoder().encode("not a mailbox"), filter: "quarterly", smallMaxBytes: 120 },
      { name: "mailbox.mbox", filePath: SAMPLE, targetId: "message:1", smallMaxBytes: 80 },
    ]);
  });

  it("summarizes the archive and lists messages", async () => {
    const inspected = await extractor.inspect(context());
    expect(inspected.metadata).toMatchObject({ messageCount: 3, withAttachments: 1, totalAttachments: 1 });
    expect(inspected.targets[0]).toMatchObject({ id: "messages", kind: "table", size: 3 });
    expect(inspected.targets.map((entry) => entry.id)).toContain("message:0");

    const table = await extractor.read(context(), { maxBytes: HARD_READ_MAX_BYTES });
    expect(table.content).toContain("Project kickoff notes");
    expect(table.content).toContain("Quarterly checklist attached");
    expect(table.content).toContain("alice@example.com");
  });

  it("shows a decoded message detail with attachments", async () => {
    const detail = await extractor.read(context(), { target: "message:2", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("Subject: Quarterly checklist attached");
    expect(detail.content).toContain("Attachments:");
    expect(detail.content).toContain("checklist.txt");
    expect(detail.content).toContain("Attached is the checklist");

    const reply = await extractor.read(context(), { target: "message:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(reply.content).toContain("the first one");
    expect(reply.content).not.toContain("<html>");
  });

  it("shows attachment entry ids and extracts attachment bytes via openEntry", async () => {
    const detail = await extractor.read(context(), { target: "message:2", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("- `attachment:2:0` — checklist.txt");

    const opened = await extractor.openEntry!(context(), { entry: "attachment:2:0", maxBytes: 1024 * 1024 });
    expect(opened.name).toBe("checklist.txt");
    expect(opened.mimeType).toBe("text/plain");
    expect(new TextDecoder().decode(opened.bytes)).toBe(
      "Checklist for the quarter:\n1. Finish design\n2. Review code\n3. Ship release\n",
    );

    await expect(
      extractor.openEntry!(context(), { entry: "attachment:2:0", maxBytes: 4 }),
    ).rejects.toMatchObject({ code: "resource-limit" });
    await expect(
      extractor.openEntry!(context(), { entry: "attachment:2:1", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
    await expect(
      extractor.openEntry!(context(), { entry: "bogus", maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "target-not-found" });
  });

  it("rejects archives larger than 512 MiB before reading", async () => {
    const oversizedContext: ExtractContext = {
      source: {
        name: "huge.mbox",
        size: MAX_ARCHIVE_BYTES + 1,
        read: async () => { throw new Error("should not read oversized mbox"); },
        readSync: () => { throw new Error("should not read oversized mbox"); },
      },
      file: { name: "huge.mbox", size: MAX_ARCHIVE_BYTES + 1 } as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversizedContext)).rejects.toMatchObject({ code: "resource-limit" });
    await expect(extractor.read(oversizedContext, { maxBytes: HARD_READ_MAX_BYTES })).rejects.toMatchObject({ code: "resource-limit" });
  });
});
