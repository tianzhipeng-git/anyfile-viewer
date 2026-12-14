import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";

import { probeIso } from "./probe";

const examples = join(process.cwd(), "examples");
const read = (name: string) => new Uint8Array(readFileSync(join(examples, name)));

function context(name: string) {
  return { file: new File([read(name)], name), signal: new AbortController().signal };
}

describe("ISO 9660 probe", () => {
  it("recognizes a real ISO 9660 image", async () => {
    await expect(probeIso(context("sample.iso"))).resolves.toBe(4);
  });

  it("rejects files that are not ISO 9660 images", async () => {
    const text = new TextEncoder().encode("this is not a disc image, just plain text padding ".repeat(40));
    await expect(probeIso({ file: new File([text], "notes.iso"), signal: new AbortController().signal })).resolves.toBe(0);
    await expect(probeIso({ file: new File([], "empty.iso"), signal: new AbortController().signal })).resolves.toBe(0);
    const tooShort = read("sample.iso").slice(0, 1000);
    await expect(probeIso({ file: new File([tooShort], "short.iso"), signal: new AbortController().signal })).resolves.toBe(0);
  });

  it("reads only a bounded header", async () => {
    const { file, reads } = createTrackedFile(read("sample.iso"), "sample.iso");
    await probeIso({ file, signal: new AbortController().signal });
    expect(reads.length).toBe(1);
    assertReadsWithin(reads, [{ start: 0, end: 16 * 2048 + 2 * 2048 }]);
  });

  it("propagates cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeIso({ file: new File([read("sample.iso")], "sample.iso"), signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
