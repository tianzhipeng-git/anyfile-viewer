import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads } from "@anyfile/viewer-test";

import { probeOfxStatement } from "./probe";

function context(content: string, name = "statement.ofx") {
  return { file: new File([content], name), signal: new AbortController().signal };
}

function sample(name: string): string {
  return readFileSync(join(process.cwd(), "examples", name), "utf8");
}

describe("ofx statement probe", () => {
  it("recognizes OFX 1.x SGML, OFX 2.x XML and the real samples", async () => {
    await expect(probeOfxStatement(context(sample("checking.ofx")))).resolves.toBe(3);
    await expect(probeOfxStatement(context(sample("credit-card.ofx")))).resolves.toBe(3);
    await expect(probeOfxStatement(context(`<OFX><BANKMSGSRSV1><STMTTRNRS></STMTTRNRS></BANKMSGSRSV1></OFX>`)))
      .resolves.toBe(3);
    await expect(probeOfxStatement(context("OFXHEADER:100\nDATA:OFXSGML\n\n<OFX></OFX>"))).resolves.toBe(3);
  });

  it("rejects unrelated text, a bare root and invalid UTF-8", async () => {
    await expect(probeOfxStatement(context("This is just a plain text note."))).resolves.toBe(0);
    await expect(probeOfxStatement(context("<OFX>"))).resolves.toBe(0);
    await expect(probeOfxStatement(context("<OFX></OFX>"))).resolves.toBe(0);
    await expect(probeOfxStatement({ file: new File([Uint8Array.of(0xff, 0xfe)], "fake.ofx"), signal: new AbortController().signal }))
      .resolves.toBe(0);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeOfxStatement({ file: new File([sample("checking.ofx")], "checking.ofx"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("reads only bounded head slices", async () => {
    const seedBytes = new TextEncoder().encode("OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1>");
    const result = await assertProbeBoundedReads(probeOfxStatement, "large.ofx", {
      seedBytes,
      virtualSize: 32 * 1024 * 1024,
    });
    expect(result.supportLevel).toBe(3);
    expect(result.stats.maxSingleReadBytes).toBeLessThanOrEqual(64 * 1024);
    expect(result.stats.totalBytesRead).toBeLessThanOrEqual(64 * 1024);
  });
});
