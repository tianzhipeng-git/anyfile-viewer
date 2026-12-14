import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { blobReader } from "./load";
import { IsoParseError, readIsoImage } from "./iso9660";

const examples = join(process.cwd(), "examples");
const sample = () => new Uint8Array(readFileSync(join(examples, "sample.iso")));

function reader(bytes: Uint8Array, signal = new AbortController().signal) {
  return blobReader(new Blob([bytes.slice()]), signal);
}

describe("ISO 9660 parser", () => {
  it("reads volume metadata and the directory tree from a real image", async () => {
    const bytes = sample();
    const image = await readIsoImage(reader(bytes), bytes.length);
    expect(image.volume.volumeLabel.length).toBeGreaterThan(0);
    expect(image.volume.blockSize).toBe(2048);
    expect(image.volume.sizeBytes).toBe(bytes.length);
    expect(image.volume.joliet).toBe(true);

    const files = image.entries.filter((entry) => entry.type === "file").map((entry) => entry.path).sort();
    expect(files).toEqual(["DATA.BIN", "README.TXT", "subdir/NOTES.TXT"].sort());
    const dir = image.entries.find((entry) => entry.type === "directory");
    expect(dir?.path).toBe("subdir");
    const readme = image.entries.find((entry) => entry.path === "README.TXT")!;
    expect(readme.size).toBeGreaterThan(0);
    expect(readme.extentLba).toBeGreaterThan(0);
  });

  it("rejects an image whose first descriptor is not a primary volume", async () => {
    const corrupt = sample().slice();
    corrupt[16 * 2048 + 1] = 0x58; // break "CD001"
    await expect(readIsoImage(reader(corrupt), corrupt.length)).rejects.toBeInstanceOf(IsoParseError);
  });

  it("propagates cancellation during the tree walk", async () => {
    const bytes = sample();
    const controller = new AbortController();
    controller.abort();
    await expect(readIsoImage(reader(bytes, controller.signal), bytes.length))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
