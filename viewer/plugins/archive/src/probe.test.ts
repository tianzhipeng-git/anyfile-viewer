import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";

import { probeArchive } from "./probe";
import { tarFixture, zipFixture } from "./test-fixtures";

function file(bytes: Uint8Array, name: string) {
  return new File([bytes.slice().buffer as ArrayBuffer], name);
}

function context(bytes: Uint8Array, name: string, signal = new AbortController().signal) {
  return { file: file(bytes, name), signal };
}

describe("archive probe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["package.zip", "package.jar", "package.whl", "package.egg", "app.pyz", "app.pyzw"])(
    "returns level 2 for a valid ZIP directory named %s",
    async (name) => expect(probeArchive(context(zipFixture(), name))).resolves.toBe(2),
  );

  it("recognizes JMOD and gzip plus TAR without a full-file read", async () => {
    const jmod = new Uint8Array(4 + zipFixture().length);
    jmod.set([0x4a, 0x4d, 1, 0]);
    jmod.set(zipFixture(), 4);
    await expect(probeArchive(context(jmod, "module.jmod"))).resolves.toBe(2);
    const compressed = gzipSync(tarFixture().bytes);
    await expect(probeArchive(context(compressed, "package.tgz"))).resolves.toBe(2);
    await expect(probeArchive(context(compressed, "package.crate"))).resolves.toBe(2);
  });

  it.each(["fake.egg", "fake.pyz", "fake.pyzw", "fake.jmod", "fake.tgz", "fake.crate"])(
    "rejects a disguised suffix %s",
    async (name) => expect(probeArchive(context(new TextEncoder().encode("not an archive"), name))).resolves.toBe(0),
  );

  it("keeps plain compression wrappers at level 1", async () => {
    await expect(probeArchive(context(gzipSync(new TextEncoder().encode("text")), "sample.gz"))).resolves.toBe(1);
  });

  it("keeps recognized archive content and empty files available for inspection", async () => {
    const gzip = gzipSync(new TextEncoder().encode("plain text"));
    await expect(probeArchive(context(gzip, "wrong.zip"))).resolves.toBe(1);
    await expect(probeArchive(context(gzip, "logs.tar.gz"))).resolves.toBe(1);
    await expect(probeArchive(context(new Uint8Array(), "empty.zip"))).resolves.toBe(1);
  });

  it("keeps compound gzip wrappers when streaming decompression is unavailable", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    await expect(probeArchive(context(gzipSync(tarFixture().bytes), "package.tgz"))).resolves.toBe(1);
  });

  it("recognizes 7z and CB7 headers and rejects disguised 7z files", async () => {
    const sevenZip = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/archive.7z")));
    await expect(probeArchive(context(sevenZip, "archive.7z"))).resolves.toBe(2);
    await expect(probeArchive(context(sevenZip, "comic.cb7"))).resolves.toBe(2);
    await expect(probeArchive(context(new TextEncoder().encode("not a 7z"), "fake.7z"))).resolves.toBe(0);
    await expect(probeArchive(context(zipFixture(), "misnamed.7z"))).resolves.toBe(1);
  });

  it("recognizes compound .tar.bz2, .tar.xz, and .tar.zst at level 2 while keeping plain wrappers at level 1", async () => {
    const bz2 = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/archive.tar.bz2")));
    const xz = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/archive.tar.xz")));
    const zst = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/archive.tar.zst")));
    for (const [bytes, names] of [
      [bz2, ["archive.tar.bz2", "archive.tbz2", "archive.tbz"]],
      [xz, ["archive.tar.xz", "archive.txz"]],
      [zst, ["archive.tar.zst", "archive.tar.zstd", "archive.tzst"]],
    ] as const) {
      for (const name of names) {
        await expect(probeArchive(context(bytes, name))).resolves.toBe(2);
      }
    }
    await expect(probeArchive(context(bz2, "plain.bz2"))).resolves.toBe(1);
    await expect(probeArchive(context(xz, "plain.xz"))).resolves.toBe(1);
    await expect(probeArchive(context(zst, "plain.zst"))).resolves.toBe(1);
    const fake = new TextEncoder().encode("not compressed");
    for (const name of ["fake.tar.bz2", "fake.tar.xz", "fake.tar.zst"]) {
      await expect(probeArchive(context(fake, name))).resolves.toBe(0);
    }
  });

  it("propagates cancellation before reading", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeArchive(context(zipFixture(), "sample.zip", controller.signal)))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
