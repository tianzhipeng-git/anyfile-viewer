import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { probeDwg } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

describe("cad-dwg real samples", () => {
  it("recognizes the minimal AC1032 DWG header by signature only", async () => {
    const file = example("sample.dwg");
    expect(file.size).toBeGreaterThanOrEqual(128);
    await expect(
      probeDwg({ file, signal: new AbortController().signal }),
    ).resolves.toBe(3);
    const signature = new TextDecoder().decode(
      new Uint8Array(readFileSync(join(__dirname, "../examples/sample.dwg")).subarray(0, 6)),
    );
    expect(signature).toBe("AC1032");
  });
});
