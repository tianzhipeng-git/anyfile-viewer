import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { readFont } from "./metadata";

function buildWoffDeflateBomb(): Uint8Array {
  const compressed = new Uint8Array(deflateSync(new Uint8Array(4 * 1024 * 1024)));
  const directoryEnd = 44 + 4 * 20;
  const totalSize = directoryEnd + compressed.byteLength;
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x774f4646); // wOFF
  view.setUint32(4, 0x00010000);
  view.setUint32(8, totalSize);
  view.setUint16(12, 4);
  const tags = ["cmap", "head", "maxp", "name"];
  tags.forEach((tag, index) => {
    const rec = 44 + index * 20;
    for (let i = 0; i < 4; i += 1) bytes[rec + i] = tag.charCodeAt(i);
    if (tag === "name") {
      view.setUint32(rec + 4, directoryEnd);
      view.setUint32(rec + 8, compressed.byteLength);
      view.setUint32(rec + 12, compressed.byteLength + 64);
    }
  });
  bytes.set(compressed, directoryEnd);
  return bytes;
}

const read = async (name: string) => {
  const bytes = new Uint8Array(await readFile(`examples/${name}`));
  return { bytes, font: await readFont(bytes, bytes.byteLength) };
};

describe("font metadata", () => {
  it("reads the name, head, maxp and OS/2 tables of an sfnt font", async () => {
    const { font } = await read("Abel-Regular.ttf");
    expect(font.metadata).toMatchObject({ family: "Abel", subfamily: "Regular", glyphs: 259, unitsPerEm: 2048 });
    expect(font.metadata.version).toContain("Version");
    expect(font.tables.map(({ tag }) => tag)).toEqual(expect.arrayContaining(["head", "maxp", "cmap", "name"]));
  });

  it("reads OpenType CFF outlines", async () => {
    const { font } = await read("SourceSans3-Regular.otf");
    expect(font.metadata.family).toContain("Source Sans");
    expect(font.metadata.glyphs).toBeGreaterThan(200);
  });

  it("decompresses WOFF tables before reading names", async () => {
    const ttf = await read("Abel-Regular.ttf");
    const { font } = await read("Abel-Regular.woff");
    expect(font.metadata).toMatchObject({ family: ttf.font.metadata.family, glyphs: ttf.font.metadata.glyphs });
  });

  it("keeps WOFF2 to the table directory because tables are Brotli-compressed", async () => {
    const { font } = await read("Abel-Regular.woff2");
    expect(font.metadata.family).toBeUndefined();
    expect(font.tables.map(({ tag }) => tag)).toEqual(expect.arrayContaining(["head", "maxp", "cmap"]));
  });

  it("rejects data without a valid directory", async () => {
    await expect(readFont(new Uint8Array(64), 64)).rejects.toThrow("Invalid font directory");
  });

  it("aborts WOFF deflate bombs that expand past declared origLength", async () => {
    const bomb = buildWoffDeflateBomb();
    await expect(readFont(bomb, bomb.byteLength)).rejects.toBeInstanceOf(RangeError);
  });
});
