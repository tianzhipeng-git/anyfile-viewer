// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HARD_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";
import { MAX_OFX_BYTES } from "./parser";

const SAMPLE = resolve(process.cwd(), "examples/checking.ofx");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function context(name = "checking.ofx"): ExtractContext {
  const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), "examples", name)));
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([new Uint8Array(bytes)], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function ofx(bytes: string): ExtractContext {
  const data = new TextEncoder().encode(bytes);
  return {
    source: createBufferBinarySource(data, "synthetic.ofx"),
    file: new File([new Uint8Array(data)], "synthetic.ofx"),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

describe("ofx statement ./extract", () => {
  it("passes extractor compliance on the sample statement", async () => {
    await assertExtractorCompliance(extractor, [
      { name: "checking.ofx", filePath: SAMPLE, invalidBytes: new TextEncoder().encode("not an ofx file"), filter: "bank", smallMaxBytes: 300 },
      { name: "checking.ofx", filePath: SAMPLE, targetId: "statement:1", filter: "DIVIDEND", smallMaxBytes: 120 },
      { name: "checking.ofx", filePath: SAMPLE, targetId: "transactions", filter: "DEBIT", smallMaxBytes: 200 },
    ]);
  });

  it("summarizes statement metadata and lists its targets", async () => {
    const inspected = await extractor.inspect(context());
    expect(inspected.metadata).toMatchObject({
      version: "102",
      statementCount: 1,
      transactionCount: 3,
      currencies: ["USD"],
      firstDate: "2011-03-31",
      lastDate: "2011-04-07",
      organization: "FAKE",
      financialId: "1101",
      serverDate: "2013-05-25",
      warningCount: 0,
    });
    expect(inspected.targets.map(({ id }) => id)).toEqual(["statements", "transactions", "statement:1"]);
  });

  it("renders statements and transactions tables with filtering", async () => {
    const statements = await extractor.read(context(), { maxBytes: HARD_READ_MAX_BYTES });
    expect(statements.content).toContain("| # | Kind | Account |");
    expect(statements.content).toContain("CHECKING");
    expect(statements.content).toContain("1452687~7");

    const filtered = await extractor.read(context(), { target: "transactions", filter: "automatic withdrawal", maxBytes: HARD_READ_MAX_BYTES });
    expect(filtered.filterApplied).toBe(true);
    expect(filtered.content).toContain("AUTOMATIC WITHDRAWAL");
    expect(filtered.content).not.toContain("DIVIDEND");
  });

  it("shows a statement detail with account, balances and transaction lines", async () => {
    const detail = await extractor.read(context(), { target: "statement:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("# Statement 1 (bank)");
    expect(detail.content).toContain("1452687~7");
    expect(detail.content).toContain("DIVIDEND EARNED");
    expect(detail.content).toContain("0.01");
    expect(detail.content).toContain("100.99");
    expect(detail.content).toContain("0000486");
  });

  it("reads credit card and multiple bank statements", async () => {
    const card = await extractor.inspect(context("credit-card.ofx"));
    expect(card.metadata).toMatchObject({ statementCount: 1, transactionCount: 1, currencies: ["AUD"] });
    const cardStatement = await extractor.read(context("credit-card.ofx"), { target: "statement:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(cardStatement.content).toContain("credit-card");
    expect(cardStatement.content).toContain("1234123412341234");

    const multiple = await extractor.inspect(context("multiple-accounts.ofx"));
    expect(multiple.metadata).toMatchObject({ statementCount: 2, transactionCount: 0 });
    expect(multiple.targets.map(({ id }) => id)).toEqual(["statements", "transactions", "statement:1", "statement:2"]);
  });

  it("reports error statuses as warnings and handles the empty-tag sample", async () => {
    const errored = await extractor.inspect(context("statement-error.ofx"));
    expect(errored.metadata).toMatchObject({ statementCount: 0, warningCount: 1 });
    const signon = await extractor.inspect(context("signon-error.ofx"));
    expect(signon.metadata).toMatchObject({ statementCount: 0, warningCount: 1 });

    const empty = await extractor.inspect(context("empty-tags.ofx"));
    expect(empty.metadata).toMatchObject({ statementCount: 1, transactionCount: 1 });
    const detail = await extractor.read(context("empty-tags.ofx"), { target: "statement:1", maxBytes: HARD_READ_MAX_BYTES });
    expect(detail.content).toContain("12345678");
    expect(detail.content).toContain("12.34");
  });

  it("bounds statement targets and rejects invalid, unknown and oversized inputs", async () => {
    const many = ofx(`<OFX>${Array.from({ length: 101 }, (_, index) =>
      `<STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><ACCTID>${index}</ACCTID></BANKACCTFROM></STMTRS>`).join("")}</OFX>`);
    const inspected = await extractor.inspect(many);
    expect(inspected.targets).toHaveLength(102);
    expect(inspected.targetsTruncated).toBe(true);

    await expect(extractor.inspect(ofx("<OFX></OFX>"))).resolves.toBeDefined();
    await expect(extractor.inspect(ofx("plain text"))).rejects.toMatchObject({ code: "invalid-file" });
    await expect(extractor.read(context(), { target: "statement:9", maxBytes: HARD_READ_MAX_BYTES }))
      .rejects.toMatchObject({ code: "target-not-found" });

    const oversized: ExtractContext = {
      source: {
        name: "huge.ofx",
        size: MAX_OFX_BYTES + 1,
        read: async () => { throw new Error("should not read"); },
        readSync: () => { throw new Error("should not read"); },
      },
      file: { name: "huge.ofx", size: MAX_OFX_BYTES + 1 } as File,
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };
    await expect(extractor.inspect(oversized)).rejects.toMatchObject({ code: "resource-limit" });
    await expect(extractor.read(oversized, { maxBytes: HARD_READ_MAX_BYTES })).rejects.toMatchObject({ code: "resource-limit" });
  });
});
