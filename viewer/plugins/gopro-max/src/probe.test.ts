import { describe, expect, it } from "vitest";

import { GOPRO_MAX_PHOTO_PROBE_BUDGET, inspectGoProMaxFile } from "./inspection";
import { probeGoProMax } from "./probe";
import { goProMaxPhotoBytes, goProMaxVideoBytes } from "./test-fixtures";
import { GOPRO_MAX_VIDEO_PROBE_BUDGET } from "./video-inspection";

const context = (file: File, signal = new AbortController().signal) => ({ file, signal });

describe("GoPro MAX probe", () => {
  it("recognizes verified equirectangular JPEG metadata", async () => {
    const file = new File([goProMaxPhotoBytes()], "photo.JPG");
    await expect(inspectGoProMaxFile(context(file))).resolves.toEqual({ kind: "photo", device: "MAX", width: 5760, height: 2880 });
    await expect(probeGoProMax(context(file))).resolves.toBe(5);
    await expect(probeGoProMax(context(new File([goProMaxPhotoBytes({ model: "Other" })], "photo.jpg")))).resolves.toBe(0);
  });

  it.each([
    ["MAX", "GoPro Max", 5760, 2880],
    ["MAX2", "GoPro Max 2", 7680, 3840],
  ] as const)("recognizes the %s %s × %s equirectangular photo layout", async (device, model, width, height) => {
    const file = new File([goProMaxPhotoBytes({ model, width, height })], device === "MAX2" ? "photo.36p" : "photo.jpg");
    await expect(inspectGoProMaxFile(context(file))).resolves.toEqual({ kind: "photo", device, width, height });
    await expect(probeGoProMax(context(file))).resolves.toBe(5);
  });

  it("rejects unknown photo dimensions and non-GoPro Max model names", async () => {
    await expect(probeGoProMax(context(new File([goProMaxPhotoBytes({ width: 1000, height: 500 })], "photo.36p")))).resolves.toBe(0);
    await expect(probeGoProMax(context(new File([goProMaxPhotoBytes({ model: "GoPro HERO12" })], "photo.36p")))).resolves.toBe(0);
  });

  it.each([
    [4096, 1344, "MAX"],
    [5952, 1920, "MAX2"],
  ] as const)("recognizes the %s × %s dual-track layout", async (width, height, device) => {
    const file = new File([goProMaxVideoBytes({ width, height })], "capture.360");
    await expect(inspectGoProMaxFile(context(file))).resolves.toMatchObject({ kind: "video", device, width, height });
    await expect(probeGoProMax(context(file))).resolves.toBe(3);
  });

  it("rejects lookalike MP4 files", async () => {
    await expect(probeGoProMax(context(new File([goProMaxVideoBytes({ videoTracks: 1 })], "capture.360")))).resolves.toBe(0);
    await expect(probeGoProMax(context(new File([goProMaxVideoBytes({ brand: false })], "capture.360")))).resolves.toBe(0);
  });

  it("reads a moov larger than the full-read budget sparsely", async () => {
    const bytes = goProMaxVideoBytes({ moovPadding: 3 * 1024 * 1024 });
    await expect(inspectGoProMaxFile(context(new File([bytes], "long-capture.360"))))
      .resolves.toMatchObject({ kind: "video", device: "MAX", width: 4096, height: 1344 });
  });

  it("cancels and keeps declared probe reads bounded", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeGoProMax(context(new File([goProMaxPhotoBytes()], "photo.jpg"), controller.signal))).rejects.toMatchObject({ name: "AbortError" });
    expect(GOPRO_MAX_PHOTO_PROBE_BUDGET).toBe(256 * 1024);
    expect(GOPRO_MAX_VIDEO_PROBE_BUDGET).toBeLessThanOrEqual(3 * 1024 * 1024);
  });
});
