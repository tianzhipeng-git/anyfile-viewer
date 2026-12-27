import { afterEach, describe, expect, it, vi } from "vitest";

import { decodeDjiOsmoCover } from "./cover-image";
import { djiOsmoVideoBytes } from "./test-fixtures";
import { inspectDjiOsmoVideo } from "./video-inspection";

function coverFixture(jpeg: Uint8Array) {
  const file = new File([djiOsmoVideoBytes({ coverJpeg: jpeg })], "cover.osv");
  return { file, inspection: inspectDjiOsmoVideo(file, new AbortController().signal) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dji-osmo cover thumbnail", () => {
  it("decodes the covr JPEG into a bitmap", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const { file, inspection } = coverFixture(jpeg);
    const cover = (await inspection)?.cover;
    expect(cover).toBeDefined();
    const close = vi.fn();
    const createImageBitmap = vi.fn().mockResolvedValue({ width: 344, height: 612, close });
    vi.stubGlobal("createImageBitmap", createImageBitmap);
    const bitmap = await decodeDjiOsmoCover(file, cover!, new AbortController().signal, "invalid", "unsupported");
    expect(bitmap.width).toBe(344);
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(createImageBitmap.mock.calls[0][0]).toBeInstanceOf(Blob);
    expect(close).not.toHaveBeenCalled();
  });

  it("rejects a span whose covr header does not match the JPEG length", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const { file, inspection } = coverFixture(jpeg);
    const cover = (await inspection)!.cover!;
    vi.stubGlobal("createImageBitmap", vi.fn());
    await expect(decodeDjiOsmoCover(file, { offset: cover.offset, size: cover.size - 1 }, new AbortController().signal, "invalid", "unsupported"))
      .rejects.toMatchObject({ code: "invalid-file" });
  });

  it("reports resource-limit for oversized cover spans and unsupported without createImageBitmap", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const { file, inspection } = coverFixture(jpeg);
    const cover = (await inspection)!.cover!;
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(decodeDjiOsmoCover(file, cover, new AbortController().signal, "invalid", "unsupported"))
      .rejects.toMatchObject({ code: "unsupported-environment" });
    vi.stubGlobal("createImageBitmap", vi.fn());
    await expect(decodeDjiOsmoCover(file, { ...cover, size: 5 * 1024 * 1024 }, new AbortController().signal, "invalid", "unsupported"))
      .rejects.toMatchObject({ code: "resource-limit" });
  });
});
