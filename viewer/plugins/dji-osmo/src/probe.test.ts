import { describe, expect, it } from "vitest";

import { DJI_OSMO_PHOTO_PROBE_BUDGET, inspectDjiOsmoFile } from "./inspection";
import { probeDjiOsmo } from "./probe";
import { projectDjiOsmoDirection } from "./projection";
import { djiOsmoPhotoBytes, djiOsmoVideoBytes } from "./test-fixtures";
import { DJI_OSMO_VIDEO_PROBE_BUDGET } from "./video-inspection";

const context = (file: File, signal = new AbortController().signal) => ({ file, signal });

describe("DJI Osmo probe", () => {
  it("recognizes the verified OQ001 equirectangular JPEG", async () => {
    const file = new File([djiOsmoPhotoBytes()], "panorama.JPG");
    await expect(inspectDjiOsmoFile(context(file))).resolves.toEqual({ kind: "photo", device: "Osmo 360", width: 15520, height: 7760 });
    await expect(probeDjiOsmo(context(file))).resolves.toBe(5);
    await expect(probeDjiOsmo(context(new File([djiOsmoPhotoBytes("Other")], "photo.jpg")))).resolves.toBe(0);
  });

  it("recognizes two 3840-square HEVC lens tracks and ignores the thumbnail", async () => {
    const file = new File([djiOsmoVideoBytes()], "capture.OSV");
    await expect(inspectDjiOsmoFile(context(file))).resolves.toMatchObject({ kind: "video", device: "Osmo 360", width: 3840, height: 3840, videoCodec: "hevc" });
    await expect(probeDjiOsmo(context(file))).resolves.toBe(3);
  });

  it("recognizes real-world OSV variants (large moov, 6K/4K, spatial/silent audio, QuickTime brand, box order)", async () => {
    // 1. Large moov (> 2 MiB) from long 100MB-1GB+ recordings via sparse box walking
    const largeMoov = new File([djiOsmoVideoBytes({
      headSignatureText: "",
      moovMarkerText: "",
      includeDjmdTrack: true,
      stszPaddingBytes: 2.5 * 1024 * 1024,
    })], "long-capture.osv");
    let largeMoovBytesRead = 0;
    const originalSlice = largeMoov.slice.bind(largeMoov);
    largeMoov.slice = (start?: number, end?: number, contentType?: string) => {
      const sliced = originalSlice(start, end, contentType);
      largeMoovBytesRead += sliced.size;
      return sliced;
    };
    await expect(inspectDjiOsmoFile(context(largeMoov))).resolves.toMatchObject({ kind: "video", width: 3840, height: 3840, videoCodec: "hevc" });
    expect(largeMoovBytesRead).toBeLessThan(128 * 1024);
    await expect(probeDjiOsmo(context(largeMoov))).resolves.toBe(3);

    // 2. 6K (3000x3000) with 4-channel spatial audio and QuickTime ftyp brand
    const spatial6k = new File([djiOsmoVideoBytes({
      brand: "qt  ",
      width: 3000,
      height: 3000,
      audioChannels: 4,
      headSignatureText: "dvtm_oq102.proto",
      moovMarkerText: "djmd",
    })], "spatial-6k.osv");
    await expect(inspectDjiOsmoFile(context(spatial6k))).resolves.toMatchObject({ kind: "video", width: 3000, height: 3000, videoCodec: "hevc" });

    // 3. 4K (1920x1920) silent timelapse (no audio track) with AVC tracks
    const silent4k = new File([djiOsmoVideoBytes({
      videoCodec: "avc1",
      width: 1920,
      height: 1920,
      audioChannels: null,
    })], "timelapse-4k.osv");
    await expect(inspectDjiOsmoFile(context(silent4k))).resolves.toMatchObject({ kind: "video", width: 1920, height: 1920, videoCodec: "avc" });

    // 4. Large leading free box (> 64 KiB) + box between mdat and moov + trailing camd box
    const complexBoxes = new File([djiOsmoVideoBytes({
      leadingFreeBytes: 72 * 1024,
      betweenMdatAndMoovBytes: 1024,
      headSignatureText: "",
      moovMarkerText: "",
      includeCamd: true,
    })], "reboxed.osv");
    await expect(probeDjiOsmo(context(complexBoxes))).resolves.toBe(3);

    // 5. Faststart layout (moov before mdat)
    const faststart = new File([djiOsmoVideoBytes({ moovFirst: true })], "faststart.osv");
    await expect(probeDjiOsmo(context(faststart))).resolves.toBe(3);
  });

  it("recognizes the leading free covr span for the cover thumbnail", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const bytes = djiOsmoVideoBytes({ coverJpeg: jpeg });
    const file = new File([bytes], "cover.osv");
    const inspection = await inspectDjiOsmoFile(context(file));
    expect(inspection).toMatchObject({ kind: "video" });
    const cover = (inspection as { cover?: { offset: number; size: number } }).cover;
    expect(cover).toEqual({ offset: bytes.length - jpeg.length - 24, size: jpeg.length });
    expect(new DataView(bytes.buffer).getUint32(cover!.offset)).toBe(jpeg.length + 24);
    expect(new TextDecoder().decode(bytes.subarray(cover!.offset + 4, cover!.offset + 8))).toBe("covr");
    expect(Array.from(bytes.subarray(cover!.offset + 24))).toEqual(Array.from(jpeg));
    await expect(inspectDjiOsmoFile(context(new File([djiOsmoVideoBytes()], "no-cover.osv")))).resolves.not.toHaveProperty("cover");
  });

  it("rejects MP4 lookalikes and unsupported layouts", async () => {
    await expect(probeDjiOsmo(context(new File([djiOsmoVideoBytes({ signature: false })], "capture.osv")))).resolves.toBe(0);
    await expect(probeDjiOsmo(context(new File([djiOsmoVideoBytes({ videoTracks: 1 })], "capture.osv")))).resolves.toBe(0);
    await expect(probeDjiOsmo(context(new File([djiOsmoVideoBytes({ width: 1920, height: 3840 })], "capture.osv")))).resolves.toBe(0);
  });

  it("uses a calibrated, opposite-facing dual-fisheye projection", () => {
    const front = projectDjiOsmoDirection([0, 0, -1], 0);
    const back = projectDjiOsmoDirection([0, 0, 1], 1);
    expect(front?.u).toBeCloseTo(0.5018217246, 8);
    expect(front?.v).toBeCloseTo(0.5017294851, 8);
    expect(back?.u).toBeCloseTo(0.5047001077, 8);
    expect(back?.v).toBeCloseTo(0.5061643697, 8);
    expect(projectDjiOsmoDirection([0, 0, 1], 0)).toBeUndefined();
  });

  it("cancels and keeps declared reads bounded", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeDjiOsmo(context(new File([djiOsmoPhotoBytes()], "photo.jpg"), controller.signal))).rejects.toMatchObject({ name: "AbortError" });
    expect(DJI_OSMO_PHOTO_PROBE_BUDGET).toBe(256 * 1024);
    expect(DJI_OSMO_VIDEO_PROBE_BUDGET).toBeLessThanOrEqual(3 * 1024 * 1024);
  });
});
