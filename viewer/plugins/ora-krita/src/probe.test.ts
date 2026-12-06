import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertProbeBoundedReads, createTrackedFile } from "@anyfile/viewer-test";
import { zipSync } from "fflate";

import { detectLayeredLayout, probeOraKrita } from "./probe";

const signal = new AbortController().signal;

function sample(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(process.cwd(), "examples", name)));
}

function sampleFile(name: string, rename = name): File {
  return new File([sample(name).slice().buffer], rename);
}

function zipFile(entries: Record<string, Uint8Array>, name: string) {
  return new File([zipSync(entries, { level: 0 }).slice().buffer as ArrayBuffer], name);
}

describe("ora-krita probe", () => {
  it("ranks real Krita and OpenRaster samples as full support", async () => {
    expect(await probeOraKrita({ file: sampleFile("Comics-USTemplate.kra", "comic.kra"), signal })).toBe(3);
    expect(await probeOraKrita({ file: sampleFile("fill_outlines.ora", "art.ora"), signal })).toBe(3);
    // No mergedimage.png but a thumbnail → still a supported OpenRaster.
    expect(await probeOraKrita({ file: sampleFile("smallimage.ora", "tiny.ora"), signal })).toBe(3);
  });

  it("rejects non-layered files, wrong extensions and ordinary ZIPs", async () => {
    expect(await probeOraKrita({ file: new File([new Uint8Array(4).buffer], "plain.png"), signal })).toBe(0);
    expect(await probeOraKrita({ file: sampleFile("Comics-USTemplate.kra", "renamed.png"), signal })).toBe(0);
    expect(await probeOraKrita({ file: zipFile({ "readme.txt": new Uint8Array(1) }, "notes.ora"), signal })).toBe(0);
    // A stack marker without any image payload is not a confident OpenRaster match.
    expect(await probeOraKrita({ file: zipFile({ "stack.xml": new Uint8Array(1) }, "bare.ora"), signal })).toBe(0);
  });

  it("only reads bounded slices of the ZIP catalog", async () => {
    const bytes = sample("Comics-USTemplate.kra");
    const { file, reads } = createTrackedFile(bytes, "comic.kra");
    await expect(probeOraKrita({ file, signal })).resolves.toBe(3);
    const maxRead = Math.max(...reads.map((read) => read.end - read.start));
    expect(maxRead).toBeLessThanOrEqual(1024 * 1024);
  });

  it("stays bounded on oversized ZIP-like files", async () => {
    const { supportLevel, stats } = await assertProbeBoundedReads(probeOraKrita, "huge.ora", {
      seedBytes: Uint8Array.of(0x50, 0x4b, 0x03, 0x04),
    });
    expect(supportLevel).toBe(0);
    expect(stats.maxSingleReadBytes).toBeLessThanOrEqual(1024 * 1024);
  });

  it("detects layout from entry names", () => {
    expect(detectLayeredLayout(new Set(["stack.xml", "mergedimage.png"]))).toBe("ora");
    expect(detectLayeredLayout(new Set(["maindoc.xml", "preview.png"]))).toBe("kra");
    expect(detectLayeredLayout(new Set(["stack.xml"]))).toBeUndefined();
    expect(detectLayeredLayout(new Set(["maindoc.xml"]))).toBeUndefined();
  });
});
