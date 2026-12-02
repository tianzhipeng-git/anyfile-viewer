import { describe, it, expect, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { createTestPng, createTestZip } from "@anyfile/viewer-test";
import { openBookZip, ProtectedBookError } from "./zip-source";
import { readBookZipCatalog } from "./zip-catalog";
const signal = () => new AbortController().signal;
const PNG = createTestPng(8, 8);
const PAGES = [1, 2].map((n) => ({ name: `volume1/${n}.png`, data: PNG }));

function fixture(name: string) {
  const bytes =
    name === "epub3.epub" ? createTestZip([
      { name: "mimetype", data: "application/epub+zip", store: true },
      { name: "OPS/chapter1.xhtml", data: "<html><body><h1>Chapter 1</h1></body></html>" },
    ])
    : name === "legacy-names.cbz" ? createTestZip([
      { name: Uint8Array.from([0x82, 0x2e, 0x70, 0x6e, 0x67]), data: PNG },
      { name: Uint8Array.from([0x83, 0x2e, 0x70, 0x6e, 0x67]), data: PNG },
    ])
    : name === "zip64.cbz" ? createTestZip(PAGES, { zip64: true })
    : name === "duplicate.cbz" ? createTestZip([{ name: "1.png", data: PNG }, { name: "1.png", data: PNG }])
    : name === "traversal.cbz" ? createTestZip([{ name: "../1.png", data: PNG }])
    : name === "bomb.cbz" ? createTestZip([{ name: "1.png", data: new Uint8Array(33 * 1024 * 1024).fill(0x78) }])
    : name === "many-entries.cbz" ? createTestZip(Array.from({ length: 10_001 }, (_, i) => ({ name: `${i}.png`, data: "x", store: true })))
    : name === "encrypted.cbz" ? createTestZip(PAGES, { encrypted: true })
    : (() => { throw new Error(`Unknown fixture: ${name}`); })();
  return new File([bytes], name);
}
describe("bounded publication ZIP source", () => {
  it("reads a selected deflated entry with CRC validation, without whole-file reads", async () => {
    const file = fixture("epub3.epub"),
      whole = vi.spyOn(file, "arrayBuffer");
    const zip = await openBookZip(file, signal());
    expect(new TextDecoder().decode(await zip.read("OPS/chapter1.xhtml", 100_000))).toContain(
      "Chapter 1",
    );
    expect(whole).not.toHaveBeenCalled();
    await zip.dispose();
    await zip.dispose();
    await expect(zip.read("mimetype", 64)).rejects.toMatchObject({ name: "AbortError" });
  });
  it("preserves distinct legacy ZIP filename bytes during routing", async () => {
    const input = fixture("legacy-names.cbz");
    expect((await readBookZipCatalog(input, signal())).names.size).toBe(2);
    const zip = await openBookZip(input, signal());
    expect([...zip.entries.keys()].sort()).toEqual(["â.png", "é.png"]);
    expect((await zip.read("é.png", 10000)).length).toBeGreaterThan(0);
    await zip.dispose();
  });
  it("reads ZIP64 indexes using the existing archive fixture", async () => {
    const file = fixture("zip64.cbz");
    expect((await readBookZipCatalog(file, signal())).layout.zip64).toBe(true);
  });
  it.each(["duplicate.cbz", "traversal.cbz"])("rejects unsafe paths: %s", async (name) => {
    await expect(openBookZip(fixture(name), signal())).rejects.toMatchObject({
      code: "invalid-file",
    });
  });
  it.each(["bomb.cbz", "many-entries.cbz"])(
    "rejects budgets before expansion: %s",
    async (name) => {
      await expect(openBookZip(fixture(name), signal())).rejects.toMatchObject({
        code: "resource-limit",
      });
    },
  );
  it("distinguishes encryption from corruption", async () => {
    await expect(openBookZip(fixture("encrypted.cbz"), signal())).rejects.toBeInstanceOf(
      ProtectedBookError,
    );
  });
  it("checks per-request limits and cancellation", async () => {
    const zip = await openBookZip(fixture("epub3.epub"), signal());
    await expect(zip.read("OPS/chapter1.xhtml", 10)).rejects.toMatchObject({
      code: "resource-limit",
    });
    const abort = new AbortController();
    abort.abort();
    await expect(zip.read("mimetype", 64, abort.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    await expect(openBookZip(fixture("epub3.epub"), abort.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    await zip.dispose();
  });
  it("scans EOCD in a single bounded tail read instead of per-byte slices", async () => {
    const payload = new Uint8Array(128 * 1024);
    payload.set([0x50, 0x4b, 0x03, 0x04], 0);
    const file = new File([payload], "broken.epub");
    const sliceSpy = vi.spyOn(file, "slice");
    await expect(readBookZipCatalog(file, signal())).rejects.toMatchObject({
      code: "invalid-file",
    });
    expect(sliceSpy.mock.calls.length).toBeLessThanOrEqual(3);
  });
  it("rejects central directories larger than 1 MiB in readBookZipCatalog by default", async () => {
    const size = 2 * 1024 * 1024;
    const payload = new Uint8Array(size);
    payload.set([0x50, 0x4b, 0x03, 0x04], 0);
    const eocdOffset = size - 22;
    const eocd = new DataView(payload.buffer, eocdOffset, 22);
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, 1, true);
    eocd.setUint16(10, 1, true);
    eocd.setUint32(12, 1024 * 1024 + 1, true);
    eocd.setUint32(16, 30, true);
    await expect(readBookZipCatalog(new File([payload], "huge-cd.epub"), signal())).rejects.toMatchObject({
      code: "resource-limit",
    });
  });
  it("allows 1–4 MiB central directories in openBookZip while rejecting >4 MiB", async () => {
    const files: Record<string, [Uint8Array, { level: 0 }]> = {};
    const prefix = "a".repeat(520);
    for (let i = 0; i < 2000; i += 1) {
      files[`${prefix}/${String(i).padStart(4, "0")}.txt`] = [strToU8("ok"), { level: 0 }];
    }
    const zipBytes = zipSync(files);
    const file = new File([new Uint8Array(zipBytes)], "large-cd.zip");
    // Probe catalog default (1 MiB) still rejects it.
    await expect(readBookZipCatalog(file, signal())).rejects.toMatchObject({
      code: "resource-limit",
    });
    // Full openBookZip allows up to 4 MiB central directory.
    const zip = await openBookZip(file, signal());
    expect(zip.entries.size).toBe(2000);
    expect(new TextDecoder().decode(await zip.read(`${prefix}/0000.txt`, 64))).toBe("ok");
    await zip.dispose();

    // Central directories > 4 MiB are still rejected by openBookZip.
    const oversizedSize = 5 * 1024 * 1024;
    const oversized = new Uint8Array(oversizedSize);
    oversized.set([0x50, 0x4b, 0x03, 0x04], 0);
    const eocd = new DataView(oversized.buffer, oversizedSize - 22, 22);
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, 1, true);
    eocd.setUint16(10, 1, true);
    eocd.setUint32(12, 4 * 1024 * 1024 + 1, true);
    eocd.setUint32(16, 30, true);
    await expect(openBookZip(new File([oversized], "too-big-cd.zip"), signal())).rejects.toMatchObject({
      code: "resource-limit",
    });
  });
  it("supports maxEntryBytes override while still enforcing read limits and zip-bomb ratio", async () => {
    const zipBytes = zipSync({
      "doc.xml": [strToU8("<doc>hello</doc>"), { level: 0 }],
      "media/video.bin": [new Uint8Array(33 * 1024 * 1024), { level: 0 }],
    });
    const file = new File([new Uint8Array(zipBytes)], "large-media.zip");

    await expect(openBookZip(file, signal())).rejects.toMatchObject({
      code: "resource-limit",
    });

    const zip = await openBookZip(file, signal(), { maxEntryBytes: Infinity });
    expect(new TextDecoder().decode(await zip.read("doc.xml", 1024))).toBe("<doc>hello</doc>");
    await expect(zip.read("media/video.bin", 16 * 1024 * 1024)).rejects.toMatchObject({
      code: "resource-limit",
    });
    await zip.dispose();

    // Zip-bomb ratio limit still rejects even with maxEntryBytes overridden.
    await expect(
      openBookZip(fixture("bomb.cbz"), signal(), { maxEntryBytes: Infinity }),
    ).rejects.toMatchObject({
      code: "resource-limit",
    });
  });
});
