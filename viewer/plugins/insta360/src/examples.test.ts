import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectInsta360File } from "./inspection";
import { probeInsta360 } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

function context(file: File) {
  return { file, signal: new AbortController().signal };
}

describe("insta360 real samples", () => {
  it("recognizes the X3 side-by-side dual-fisheye INSP photo", async () => {
    const file = example("sample-x3.insp");
    await expect(inspectInsta360File(context(file))).resolves.toMatchObject({
      kind: "photo",
      device: "X3",
      width: 5952,
      height: 2976,
    });
    await expect(probeInsta360(context(file))).resolves.toBe(5);
  });

  it("recognizes the X3 paired-file INSV video by its strict name", async () => {
    const file = example("VID_20230813_194503_00_713.insv");
    await expect(inspectInsta360File(context(file))).resolves.toMatchObject({
      kind: "video",
      device: "X3",
      layout: "paired-files",
      role: "00",
      width: 2880,
      height: 2880,
    });
    await expect(probeInsta360(context(file))).resolves.toBe(3);
  });

  const panoramaPath = process.env.INSTA360_PANORAMA_TEST_FILE;
  it.runIf(panoramaPath)("recognizes a real Insta360 equirectangular panorama JPEG", async () => {
    const file = new File([readFileSync(panoramaPath!)], "IMG_20260814_160538_00_014 Panorama.jpg");
    await expect(inspectInsta360File(context(file))).resolves.toMatchObject({
      kind: "photo",
      layout: "equirectangular",
      device: "Insta360",
      width: 15520,
      height: 7760,
    });
    await expect(probeInsta360(context(file))).resolves.toBe(5);
  });
});
