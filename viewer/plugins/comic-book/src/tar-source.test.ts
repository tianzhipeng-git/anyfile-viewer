import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createTestPng } from "@anyfile/viewer-test";
import { openComicTar } from "./tar-source";
import { parseComic } from "./model";
import { probeComicBook } from "./probe";

function createUstarTar(name: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const padded = Math.ceil(data.length / 512) * 512;
  const out = new Uint8Array(new ArrayBuffer(512 + padded + 1024));
  out.set(encoder.encode(name), 0);
  out.set(encoder.encode("0000644\0"), 100);
  out.set(encoder.encode("0000000\0"), 108);
  out.set(encoder.encode("0000000\0"), 116);
  out.set(encoder.encode(`${data.length.toString(8).padStart(11, "0")}\0`), 124);
  out.set(encoder.encode("00000000000\0"), 136);
  out.fill(0x20, 148, 156);
  out[156] = 0x30; // regular file
  out.set(encoder.encode("ustar\0"), 257);
  out.set(encoder.encode("00"), 263);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += out[i];
  out.set(encoder.encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
  out.set(data, 512);
  return out;
}

const file = (name: string) =>
  name === "traversal.cbt"
    ? new File([createUstarTar("../page.png", createTestPng(8, 8))], name)
    : new File([readFileSync(resolve("examples", name))], name);
describe("Comic container routing and TAR ranges", () => {
  it.each(["pages.cbt", "rar4.cbr", "rar5.cbr", "pages.cb7"])("routes %s without a decoder", async name => {
    const input = file(name); vi.spyOn(input,"arrayBuffer").mockRejectedValue(new Error("Whole file read"));
    expect(await probeComicBook({ file: input, signal: new AbortController().signal })).toBe(4);
  });
  it("keeps natural ordering and reads only requested TAR data", async () => {
    const controller = new AbortController(), input = file("pages.cbt");
    vi.spyOn(input,"arrayBuffer").mockRejectedValue(new Error("Whole file read"));
    const source = await openComicTar(input, controller.signal), comic = await parseComic(source,controller.signal);
    expect(comic.pages.map(p=>p.path)).toEqual([1,2,3,4,10].map(n=>`volume1/${n}.png`));
    expect((await source.read(comic.pages[0].path,1024))[0]).toBe(137);
    await expect(source.read(comic.pages[0].path,1)).rejects.toMatchObject({ code:"resource-limit" });
    controller.abort(); await expect(source.read(comic.pages[0].path,1024)).rejects.toMatchObject({ name:"AbortError" });
    await source.dispose(); await source.dispose(); expect(source.entries.size).toBe(0);
  });
  it("rejects path escapes and damaged checksums", async () => {
    const signal = new AbortController().signal;
    await expect(openComicTar(file("traversal.cbt"),signal)).rejects.toMatchObject({ code:"invalid-file" });
    const bytes = new Uint8Array(await file("pages.cbt").arrayBuffer());bytes[0]^=1;
    await expect(openComicTar(new File([bytes],"bad.cbt"),signal)).rejects.toMatchObject({ code:"invalid-file" });
  });
});
