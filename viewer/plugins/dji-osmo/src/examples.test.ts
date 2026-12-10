import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectDjiOsmoFile } from "./inspection";
import { probeDjiOsmo } from "./probe";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

const context = (file: File) => ({ file, signal: new AbortController().signal });

describe("dji-osmo real samples", () => {
  it("recognizes the OQ001 equirectangular JPEG panorama metadata", async () => {
    const file = example("sample-osmo.jpg");
    await expect(inspectDjiOsmoFile(context(file))).resolves.toEqual({
      kind: "photo",
      device: "Osmo 360",
      width: 15520,
      height: 7760,
    });
    await expect(probeDjiOsmo(context(file))).resolves.toBe(5);
  });

  it("recognizes the OSV container's dual 3840-square HEVC lens tracks", async () => {
    const file = example("sample-osmo.osv");
    await expect(inspectDjiOsmoFile(context(file))).resolves.toMatchObject({
      kind: "video",
      device: "Osmo 360",
      width: 3840,
      height: 3840,
    });
    await expect(probeDjiOsmo(context(file))).resolves.toBe(3);
  });
});
