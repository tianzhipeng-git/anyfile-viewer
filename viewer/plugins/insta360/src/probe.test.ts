import { describe, expect, it } from "vitest";

import { inspectInsta360File } from "./inspection";
import { probeInsta360 } from "./probe";
import { modernInsvBytes, x3DngBytes, x3InsvBytes, x3LrvBytes, x3PanoramaPhotoBytes, x3PhotoBytes } from "./test-fixtures";

function context(file: File, signal = new AbortController().signal) {
  return { file, signal };
}

describe("Insta360 probe", () => {
  it("accepts Insta360 side-by-side dual-fisheye JPEG variants", async () => {
    const valid = new File([x3PhotoBytes()], "photo.insp");
    expect(await inspectInsta360File(context(valid))).toMatchObject({ kind: "photo", device: "X3", width: 5952, height: 2976 });
    expect(await probeInsta360(context(valid))).toBe(5);
    await expect(inspectInsta360File(context(new File([x3PhotoBytes("Insta360 X4", 11904, 5952)], "photo.insp"))))
      .resolves.toMatchObject({ kind: "photo", device: "X4", width: 11904, height: 5952 });
    await expect(inspectInsta360File(context(new File([x3PhotoBytes("Insta360 ONE X2", 6080, 3040)], "photo.insp"))))
      .resolves.toMatchObject({ device: "ONE X2", width: 6080, height: 3040 });
    expect(await probeInsta360(context(new File([x3PhotoBytes("Other camera")], "photo.insp")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PhotoBytes("Insta360 X3", 4000, 3000)], "photo.insp")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PhotoBytes("Insta360 X3", 20000, 10000)], "photo.insp")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PhotoBytes()], "photo.jpg")))).toBe(0);
  });

  it("accepts Insta360 equirectangular panorama JPEGs and rejects cropped or generic panoramas", async () => {
    const valid = new File([x3PanoramaPhotoBytes()], "IMG_20260814_160538_00_014 Panorama.jpg");
    await expect(inspectInsta360File(context(valid))).resolves.toMatchObject({
      kind: "photo", layout: "equirectangular", device: "Insta360", width: 15520, height: 7760,
    });
    expect(await probeInsta360(context(valid))).toBe(5);

    const x6 = new File([x3PanoramaPhotoBytes({ model: "Insta360 X6" })], "panorama.jpeg");
    await expect(inspectInsta360File(context(x6))).resolves.toMatchObject({ layout: "equirectangular", device: "X6" });

    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes()], "panorama.insp")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ projectionType: null })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ usePanoramaViewer: false })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ make: "Other" })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ model: "Other camera" })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ fullWidth: 12000 })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ width: 15520, height: 7000 })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ width: 1000, height: 500 })], "panorama.jpg")))).toBe(0);
    expect(await probeInsta360(context(new File([x3PanoramaPhotoBytes({ width: 20000, height: 10000 })], "panorama.jpg")))).toBe(0);
  });

  it("routes only the verified X3 top-bottom DNG layout", async () => {
    const valid = new File([x3DngBytes()], "photo.dng");
    await expect(inspectInsta360File(context(valid))).resolves.toEqual({
      kind: "raw", device: "X3", width: 2976, height: 5952, layout: "tb", lensSize: 2976,
      make: "Arashi Vision", model: "Insta360 X3",
    });
    await expect(probeInsta360(context(valid))).resolves.toBe(3);
    await expect(probeInsta360(context(new File([x3DngBytes({ model: "Other camera" })], "photo.dng")))).resolves.toBe(0);
    await expect(probeInsta360(context(new File([x3DngBytes({ width: 3000 })], "photo.dng")))).resolves.toBe(0);
    await expect(probeInsta360(context(new File([x3DngBytes({ dng: false })], "photo.dng")))).resolves.toBe(0);

    const x6 = new File([x3DngBytes({ model: "Insta360 X6", width: 15520, height: 7760 })], "x6.dng");
    await expect(inspectInsta360File(context(x6))).resolves.toMatchObject({
      kind: "raw", device: "X6", width: 15520, height: 7760, layout: "sbs", lensSize: 7760,
    });
  });

  it("uses the TIFF IFD offset for a bounded DNG directory read", async () => {
    const directoryOffset = 128 * 1024;
    const file = new File([x3DngBytes({ directoryOffset })], "photo.dng");
    const originalSlice = file.slice.bind(file);
    const reads: Array<{ start: number; end: number }> = [];
    Object.defineProperty(file, "slice", { value(start = 0, end = file.size, type?: string) {
      reads.push({ start: Number(start), end: Number(end) });
      return originalSlice(start, end, type);
    } });

    await expect(probeInsta360(context(file))).resolves.toBe(3);
    expect(reads).toEqual([
      { start: 0, end: 8 },
      { start: directoryOffset, end: file.size },
    ]);
  });

  it("locates moov from the extended mdat size and validates tracks", async () => {
    const valid = x3LrvBytes();
    const file = new File([valid.bytes], "proxy.lrv");
    const inspection = await inspectInsta360File(context(file));
    expect(inspection).toMatchObject({ kind: "video", width: 1024, height: 512, moovOffset: valid.moovOffset });
    expect(await probeInsta360(context(file))).toBe(3);

    const wrongLayout = x3LrvBytes({ width: 960 });
    expect(await probeInsta360(context(new File([wrongLayout.bytes], "proxy.lrv")))).toBe(0);
  });

  it("performs bounded, targeted reads instead of scanning the media payload", async () => {
    const fixture = x3LrvBytes({ padding: 300 * 1024 });
    const file = new File([fixture.bytes], "proxy.lrv");
    const originalSlice = file.slice.bind(file);
    const reads: Array<{ start: number; end: number }> = [];
    Object.defineProperty(file, "slice", { value(start = 0, end = file.size, type?: string) {
      reads.push({ start: Number(start), end: Number(end) });
      return originalSlice(start, end, type);
    } });

    expect(await probeInsta360(context(file))).toBe(3);
    expect(reads).toEqual([
      { start: 0, end: 64 * 1024 },
      { start: fixture.moovOffset, end: fixture.moovOffset + 16 },
      { start: fixture.moovOffset, end: fixture.moovOffset + fixture.moovBytes },
    ]);
  });

  it("accepts strictly named X3 paired-file INSV files", async () => {
    const fixture = x3InsvBytes();
    const front = new File([fixture.bytes], "VID_20230813_194503_00_713.insv");
    await expect(inspectInsta360File(context(front))).resolves.toMatchObject({
      kind: "video", device: "X3", layout: "paired-files", role: "00", width: 2880, height: 2880,
    });
    await expect(probeInsta360(context(front))).resolves.toBe(3);
    await expect(probeInsta360(context(new File([fixture.bytes], "unrelated.insv")))).resolves.toBe(0);
    await expect(inspectInsta360File(context(new File([fixture.bytes], "PRO_VID_20230813_194503_10_713.insv"))))
      .resolves.toMatchObject({ layout: "paired-files", role: "10" });
  });

  it("accepts codec, audio and resolution variants of known layouts", async () => {
    const hevcPaired = x3InsvBytes({ codec: "hvc1" });
    await expect(inspectInsta360File(context(new File([hevcPaired.bytes], "VID_20230813_194503_00_713.insv"))))
      .resolves.toMatchObject({ device: "X3", layout: "paired-files" });

    const ambisonicProxy = x3LrvBytes({ audioChannels: 4 });
    await expect(probeInsta360(context(new File([ambisonicProxy.bytes], "proxy.lrv")))).resolves.toBe(3);
    const silentProxy = x3LrvBytes({ audio: false });
    await expect(probeInsta360(context(new File([silentProxy.bytes], "proxy.lrv")))).resolves.toBe(3);

    const unknownProxy = x3LrvBytes({ width: 1440, height: 720, codec: "hvc1", trailerModel: "X5" });
    await expect(inspectInsta360File(context(new File([unknownProxy.bytes], "LRV_20250101_120000_01_001.lrv"))))
      .resolves.toMatchObject({ device: "X5", layout: "sbs", width: 1440, height: 720 });

    const oneX = x3LrvBytes({ width: 5760, height: 2880 });
    await expect(inspectInsta360File(context(new File([oneX.bytes], "VID_20200101_120000_00_001.insv"))))
      .resolves.toMatchObject({ device: "Insta360", layout: "sbs", width: 5760, height: 2880 });

    const otherPaired = x3InsvBytes({ width: 2560, trailerModel: "ONE X2" });
    await expect(inspectInsta360File(context(new File([otherPaired.bytes], "VID_20210101_120000_10_002.insv"))))
      .resolves.toMatchObject({ device: "ONE X2", layout: "paired-files", width: 2560 });

    const flat = x3LrvBytes({ width: 1920, height: 1080 });
    await expect(probeInsta360(context(new File([flat.bytes], "proxy.lrv")))).resolves.toBe(0);
  });

  it("recognizes One RS, X4 proxy and model-specific single-file dual-track layouts", async () => {
    const oneRs = x3InsvBytes({ width: 3072 });
    await expect(inspectInsta360File(context(new File([oneRs.bytes], "VID_20220625_140410_00_008.insv"))))
      .resolves.toMatchObject({ device: "One RS", layout: "paired-files", width: 3072, height: 3072 });

    const oneRsProxy = x3LrvBytes({ width: 768, height: 384 });
    await expect(inspectInsta360File(context(new File([oneRsProxy.bytes], "LRV_20220625_140410_11_008.insv"))))
      .resolves.toMatchObject({ device: "One RS", layout: "sbs", width: 768, height: 384 });

    const x4Proxy = x3LrvBytes({ width: 1664, height: 832 });
    await expect(inspectInsta360File(context(new File([x4Proxy.bytes], "LRV_20240414_135511_01_027.lrv"))))
      .resolves.toMatchObject({ device: "X4", layout: "sbs", width: 1664, height: 832 });

    const modern = modernInsvBytes();
    await expect(inspectInsta360File(context(new File([modern.bytes], "any-name.insv"))))
      .resolves.toMatchObject({ device: "X5", layout: "dual-track", width: 3840, height: 3840, projection: { kind: "mei" } });
    await expect(probeInsta360(context(new File([modern.bytes], "any-name.insv")))).resolves.toBe(3);

    const missingLens = modernInsvBytes({ videoTracks: 1 });
    await expect(probeInsta360(context(new File([missingLens.bytes], "any-name.insv")))).resolves.toBe(0);

    const x6 = modernInsvBytes({ model: "X6" });
    await expect(inspectInsta360File(context(new File([x6.bytes], "x6.insv"))))
      .resolves.toMatchObject({ device: "X6", layout: "dual-track" });

    const x4 = modernInsvBytes({ model: "X4" });
    await expect(inspectInsta360File(context(new File([x4.bytes], "x4.insv"))))
      .resolves.toMatchObject({ device: "X4", layout: "dual-track", projection: { kind: "mei" } });

    const futureModel = modernInsvBytes({ model: "X7", width: 4096, codec: "avc1" });
    await expect(inspectInsta360File(context(new File([futureModel.bytes], "x7.insv"))))
      .resolves.toMatchObject({ device: "X7", layout: "dual-track", width: 4096, projection: undefined });
  });

  it("accepts dual-track files named .lrv as well as .insv", async () => {
    const modern = modernInsvBytes({ model: "X5" });
    await expect(inspectInsta360File(context(new File([modern.bytes], "x5.lrv"))))
      .resolves.toMatchObject({ kind: "video", device: "X5", layout: "dual-track", width: 3840, height: 3840 });
    await expect(probeInsta360(context(new File([modern.bytes], "x5.lrv")))).resolves.toBe(3);
  });

  it("reads large (>16 MiB) moov boxes sparsely and caches probe results across open", async () => {
    const fixture = modernInsvBytes({
      model: "X5",
      stszPaddingBytes: 8.5 * 1024 * 1024,
      betweenMdatAndMoov: true,
    });
    expect(fixture.moovBytes).toBeGreaterThan(16 * 1024 * 1024);
    const file = new File([fixture.bytes], "large-x5.insv");
    const originalSlice = file.slice.bind(file);
    let totalBytesRead = 0;
    let sliceCount = 0;
    Object.defineProperty(file, "slice", { value(start = 0, end = file.size, type?: string) {
      const s = Number(start);
      const e = Number(end);
      totalBytesRead += Math.max(0, e - s);
      sliceCount += 1;
      return originalSlice(start, end, type);
    } });

    await expect(probeInsta360(context(file))).resolves.toBe(3);
    expect(totalBytesRead).toBeLessThan(128 * 1024);
    const readsAfterProbe = sliceCount;
    await expect(inspectInsta360File(context(file))).resolves.toMatchObject({
      kind: "video", device: "X5", layout: "dual-track", width: 3840, height: 3840, moovOffset: fixture.moovOffset,
    });
    expect(sliceCount).toBe(readsAfterProbe);
  });

  it("accepts multi-audio, non-AAC, silent dual-track, QuickTime, and renamed paired INSV files", async () => {
    const multiAudio = modernInsvBytes({ model: "X5", audioCodecs: ["sowt", "mp4a"] });
    await expect(inspectInsta360File(context(new File([multiAudio.bytes], "multi-audio.insv"))))
      .resolves.toMatchObject({ device: "X5", layout: "dual-track", width: 3840 });

    const pcmOnly = modernInsvBytes({ model: "X4", audioCodecs: ["sowt"] });
    await expect(probeInsta360(context(new File([pcmOnly.bytes], "pcm.insv")))).resolves.toBe(3);

    const silent = modernInsvBytes({ model: "X5", audioCodecs: [], brand: "qt  " });
    await expect(inspectInsta360File(context(new File([silent.bytes], "timelapse.insv"))))
      .resolves.toMatchObject({ device: "X5", layout: "dual-track", width: 3840 });

    const pairedFixture = x3InsvBytes();
    for (const [name, role] of [
      ["VID_20230813_194503_00_713 (1).insv", "00"],
      ["trip_VID_20230813_194503_10_713.insv", "10"],
      ["vacation_00.insv", "00"],
      ["vacation_10_002.insv", "10"],
      ["00_beach.insv", "00"],
      ["10-beach.insv", "10"],
    ] as const) {
      await expect(inspectInsta360File(context(new File([pairedFixture.bytes], name))))
        .resolves.toMatchObject({ device: "X3", layout: "paired-files", role, width: 2880 });
    }
  });

  it("preserves standard AbortError cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeInsta360(context(new File([x3PhotoBytes()], "photo.insp"), controller.signal)))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
