// Run with Node 24: node viewer/plugins/dicom/examples/generate.mjs
import { writeFile } from "node:fs/promises";
import {
  dicomFixture,
  encodeJpegBaselineFrame,
  encodeJpegLosslessFrame,
  encodeRleFrame,
} from "../src/fixtures.ts";

const width = 128, height = 128;
const monoFrames = [];
for (let frame = 0; frame < 3; frame++) {
  const framePixels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = Math.hypot(x - 64 + frame * 10, y - 64);
      framePixels.push(distance < 48 ? Math.round(1500 - distance * 35) : -1000);
    }
  }
  monoFrames.push(framePixels);
}
const mono = dicomFixture({ width, height, frames: 3, pixels: monoFrames.flat(), signed: true, center: 0, window: 2400 });
await writeFile(new URL("synthetic-multiframe.dcm", import.meta.url), mono);

const rgb = [];
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) rgb.push(x * 2, y * 2, 255 - x * 2);
}
await writeFile(new URL("synthetic-rgb.dicom", import.meta.url), dicomFixture({ width, height, pixels: rgb, bits: 8, samples: 3, photometric: "RGB", planar: 0 }));
await writeFile(new URL("synthetic-metadata-only.dcm", import.meta.url), dicomFixture({ photometric: "PALETTE COLOR" }));

// Compressed transfer syntax examples: RLE Lossless (multi-frame with BOT), JPEG Lossless SV1, JPEG Baseline YBR_FULL_422.
const rleFrames = monoFrames.slice(0, 2).map((framePixels) => encodeRleFrame(framePixels, width, height, 1, 16));
await writeFile(
  new URL("synthetic-rle.dcm", import.meta.url),
  dicomFixture({
    syntax: "1.2.840.10008.1.2.5",
    width,
    height,
    frames: 2,
    bits: 16,
    signed: true,
    center: 0,
    window: 2400,
    encapsulatedFrames: rleFrames,
    withBot: true,
  }),
);

const jpegLosslessFrame = encodeJpegLosslessFrame(monoFrames[0], width, height, 1, 16, { ss: 1 });
await writeFile(
  new URL("synthetic-jpeg-lossless.dcm", import.meta.url),
  dicomFixture({
    syntax: "1.2.840.10008.1.2.4.70",
    width,
    height,
    frames: 1,
    bits: 16,
    signed: true,
    center: 0,
    window: 2400,
    encapsulatedFrames: [jpegLosslessFrame],
  }),
);

const jpegBaselineFrame = encodeJpegBaselineFrame(rgb, width, height, 3, 95);
await writeFile(
  new URL("synthetic-jpeg-baseline.dcm", import.meta.url),
  dicomFixture({
    syntax: "1.2.840.10008.1.2.4.50",
    width,
    height,
    frames: 1,
    bits: 8,
    samples: 3,
    photometric: "YBR_FULL_422",
    planar: 0,
    encapsulatedFrames: [jpegBaselineFrame],
  }),
);
