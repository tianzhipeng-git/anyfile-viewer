import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectPxd } from "./inspect";

function example(name: string) {
  return new File([readFileSync(join(__dirname, "../examples", name))], name);
}

describe("pixelmator-pxd real samples", () => {
  it("reads the metadata and Quick Look preview from a real PXD package", async () => {
    const file = example("sample.pxd");
    const inspection = await inspectPxd(file, new AbortController().signal);
    expect(inspection).toMatchObject({ hasMetadata: true });
    expect(inspection?.previewName).toContain("QuickLook/Thumbnail");
  });
});
