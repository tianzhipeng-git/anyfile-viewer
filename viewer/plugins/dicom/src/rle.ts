import { ViewerError } from "@anyfile/viewer-protocol";

const RLE_HEADER_BYTES = 64;
const MAX_RLE_SEGMENTS = 15;
const invalid = (detail = "Invalid DICOM RLE pixel data.") => new ViewerError("invalid-file", detail);

function decodeRleSegment(input: Uint8Array, start: number, end: number, expectedLength: number): Uint8Array {
  const out = new Uint8Array(expectedLength);
  let inPos = start;
  let outPos = 0;

  while (outPos < expectedLength && inPos < end) {
    const control = input[inPos++];
    if (control <= 127) {
      const count = control + 1;
      if (inPos + count > end || outPos + count > expectedLength) {
        throw invalid("DICOM RLE literal run overflows segment bounds.");
      }
      out.set(input.subarray(inPos, inPos + count), outPos);
      inPos += count;
      outPos += count;
    } else if (control >= 129) {
      const count = 257 - control;
      if (inPos >= end || outPos + count > expectedLength) {
        throw invalid("DICOM RLE repeat run overflows segment bounds.");
      }
      const value = input[inPos++];
      out.fill(value, outPos, outPos + count);
      outPos += count;
    }
    // control === 128 is a PackBits no-op.
  }

  if (outPos !== expectedLength) {
    throw invalid("Truncated DICOM RLE segment.");
  }
  return out;
}

/**
 * Decodes a single DICOM RLE Lossless frame (Transfer Syntax 1.2.840.10008.1.2.5, PS3.5 Annex G)
 * into little-endian (16-bit) or interleaved (8-bit RGB/YBR) pixel bytes.
 */
export function decodeRleFrame(
  compressed: Uint8Array,
  width: number,
  height: number,
  samples: number,
  bits: number,
): Uint8Array {
  if (compressed.length < RLE_HEADER_BYTES) throw invalid();
  const bytesPerSample = bits / 8;
  const expectedSegments = samples * bytesPerSample;
  if (expectedSegments < 1 || expectedSegments > MAX_RLE_SEGMENTS) throw invalid();

  const view = new DataView(compressed.buffer, compressed.byteOffset, compressed.byteLength);
  const numSegments = view.getUint32(0, true);
  if (numSegments !== expectedSegments) {
    throw invalid(`Expected ${expectedSegments} RLE segments, found ${numSegments}.`);
  }

  const offsets: number[] = [];
  for (let i = 0; i < numSegments; i++) {
    const offset = view.getUint32((i + 1) * 4, true);
    if (offset < RLE_HEADER_BYTES || offset > compressed.length) {
      throw invalid("RLE segment offset is out of bounds.");
    }
    if (i > 0 && offset < offsets[i - 1]) {
      throw invalid("RLE segment offsets are not monotonic.");
    }
    offsets.push(offset);
  }

  const pixels = width * height;
  const planes: Uint8Array[] = [];
  for (let i = 0; i < numSegments; i++) {
    const start = offsets[i];
    const end = i + 1 < numSegments ? offsets[i + 1] : compressed.length;
    planes.push(decodeRleSegment(compressed, start, end, pixels));
  }

  if (samples === 1 && bits === 8) {
    return planes[0];
  }
  if (samples === 1 && bits === 16) {
    // DICOM RLE stores MSB segment first, then LSB segment. Output little-endian uint16 bytes.
    const out = new Uint8Array(pixels * 2);
    const high = planes[0];
    const low = planes[1];
    for (let i = 0; i < pixels; i++) {
      out[i * 2] = low[i];
      out[i * 2 + 1] = high[i];
    }
    return out;
  }
  if (samples === 3 && bits === 8) {
    // Interleave the 3 decoded color planes into sample-interleaved order.
    const out = new Uint8Array(pixels * 3);
    const c0 = planes[0];
    const c1 = planes[1];
    const c2 = planes[2];
    for (let i = 0; i < pixels; i++) {
      const dst = i * 3;
      out[dst] = c0[i];
      out[dst + 1] = c1[i];
      out[dst + 2] = c2[i];
    }
    return out;
  }
  throw invalid("Unsupported RLE sample configuration.");
}
