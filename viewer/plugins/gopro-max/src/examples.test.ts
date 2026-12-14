import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectGoProMaxFile } from "./inspection";
import { probeGoProMax } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

const context = (file: File) => ({ file, signal: new AbortController().signal });

describe("gopro-max real samples", () => {
  it("recognizes the MAX equirectangular JPEG photo metadata", async () => {
    const file = example("sample-max.jpg");
    await expect(inspectGoProMaxFile(context(file))).resolves.toEqual({
      kind: "photo",
      device: "MAX",
      width: 5760,
      height: 2880,
    });
    await expect(probeGoProMax(context(file))).resolves.toBe(5);
  });

  it("recognizes the .360 dual-track video layout", async () => {
    const file = example("sample-max.360");
    await expect(inspectGoProMaxFile(context(file))).resolves.toMatchObject({
      kind: "video",
      device: "MAX",
      width: 4096,
      height: 1344,
    });
    await expect(probeGoProMax(context(file))).resolves.toBe(3);
  });
});
