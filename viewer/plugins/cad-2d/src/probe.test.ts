import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { probeCad2d } from "./probe";

const validDxf = "0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n";
const SAMPLE_BINARY_DXF = resolve(__dirname, "../examples/sample-binary.dxf");

describe("CAD 2D probe", () => {
  it("returns level 3 for ASCII and Binary DXF section headers", async () => {
    const signal = new AbortController().signal;
    await expect(probeCad2d({ file: new File([validDxf], "sample.dxf"), signal })).resolves.toBe(3);

    const binaryBytes = readFileSync(SAMPLE_BINARY_DXF);
    await expect(probeCad2d({ file: new File([binaryBytes], "sample-binary.dxf"), signal })).resolves.toBe(3);
  });

  it("rejects empty, truncated binary, random binary, and mismatched files", async () => {
    const signal = new AbortController().signal;
    await expect(probeCad2d({ file: new File([], "empty.dxf"), signal })).resolves.toBe(0);
    await expect(probeCad2d({ file: new File(["AutoCAD Binary DXF\r\n\x1a\x00"], "truncated-binary.dxf"), signal })).resolves.toBe(0);
    await expect(probeCad2d({ file: new File([new Uint8Array([0x00, 0x01, 0x02, 0x03])], "random.dxf"), signal })).resolves.toBe(0);
    await expect(probeCad2d({ file: new File(["plain text"], "fake.dxf"), signal })).resolves.toBe(0);
  });
});
