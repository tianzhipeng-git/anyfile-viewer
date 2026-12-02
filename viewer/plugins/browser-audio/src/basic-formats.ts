import type { AudioFileInspection } from "./types";

const MAX_CHUNKS = 128;
// Layer III bitrate index tables (kbps). MPEG-1 differs from MPEG-2/2.5.
const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG1_SAMPLE_RATES = [44_100, 48_000, 32_000];
const MPEG2_SAMPLE_RATES = [22_050, 24_000, 16_000];
const MPEG25_SAMPLE_RATES = [11_025, 12_000, 8_000];

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function u16le(bytes: Uint8Array, offset: number) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u32le(bytes: Uint8Array, offset: number) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function parseMp3Frame(bytes: Uint8Array, offset: number) {
  if (offset + 4 > bytes.length || bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) return undefined;
  // Version: 00=MPEG-2.5, 01=reserved, 10=MPEG-2, 11=MPEG-1. Layer: 01=Layer III.
  const version = (bytes[offset + 1] >> 3) & 0x03;
  if (version === 1 || ((bytes[offset + 1] >> 1) & 0x03) !== 1) return undefined;
  const bitrateIndex = (bytes[offset + 2] >> 4) & 0x0f;
  const sampleRateIndex = (bytes[offset + 2] >> 2) & 0x03;
  if (sampleRateIndex === 3) return undefined;
  const bitrate = (version === 3 ? MPEG1_BITRATES : MPEG2_BITRATES)[bitrateIndex];
  const sampleRate = (version === 3 ? MPEG1_SAMPLE_RATES : version === 2 ? MPEG2_SAMPLE_RATES : MPEG25_SAMPLE_RATES)[sampleRateIndex];
  if (!bitrate || !sampleRate) return undefined;
  const padding = (bytes[offset + 2] >> 1) & 1;
  return {
    channels: (bytes[offset + 3] >> 6) === 3 ? 1 : 2,
    length: Math.floor((version === 3 ? 144_000 : 72_000) * bitrate / sampleRate) + padding,
    sampleRate,
  };
}

export function inspectMp3Frames(bytes: Uint8Array): AudioFileInspection | undefined {
  let offset = 0;
  for (let scanned = 0; scanned < 16 && offset + 4 <= bytes.length; scanned += 1, offset += 1) {
    const first = parseMp3Frame(bytes, offset);
    if (!first) continue;
    const second = parseMp3Frame(bytes, offset + first.length);
    if (!second || second.sampleRate !== first.sampleRate || second.channels !== first.channels) continue;
    return { container: "MP3", codec: "MP3", mimeType: "audio/mpeg", channels: first.channels, sampleRate: first.sampleRate };
  }
  return undefined;
}

export function inspectWave(bytes: Uint8Array): AudioFileInspection | undefined {
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") return undefined;
  const declaredSize = u32le(bytes, 4) + 8;
  if (declaredSize < 44) return undefined;
  let format: number | undefined;
  let channels: number | undefined;
  let sampleRate: number | undefined;
  let bitsPerSample: number | undefined;
  let hasData = false;
  let offset = 12;
  for (let count = 0; count < MAX_CHUNKS && offset + 8 <= bytes.length; count += 1) {
    const type = ascii(bytes, offset, 4);
    const size = u32le(bytes, offset + 4);
    const end = offset + 8 + size;
    if (!Number.isSafeInteger(end) || end > declaredSize) return undefined;
    if (type === "fmt " && size >= 16 && offset + 24 <= bytes.length) {
      format = u16le(bytes, offset + 8);
      channels = u16le(bytes, offset + 10);
      sampleRate = u32le(bytes, offset + 12);
      bitsPerSample = u16le(bytes, offset + 22);
      if (format === 0xfffe && size >= 40 && offset + 48 <= bytes.length) {
        const guidTail = [0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
        if (!guidTail.every((value, index) => bytes[offset + 36 + index] === value)) return undefined;
        format = u16le(bytes, offset + 32);
      }
    }
    if (type === "data") {
      hasData = size > 0;
      break;
    }
    if (end > bytes.length) return undefined;
    offset = end + (size & 1);
  }
  const supported = (format === 1 && [16, 24].includes(bitsPerSample ?? 0)) || (format === 3 && bitsPerSample === 32);
  if (!supported || !hasData || !channels || channels > 2 || !sampleRate || sampleRate > 192_000) return undefined;
  return {
    container: "WAVE",
    codec: format === 3 ? "PCM F32LE" : `PCM S${bitsPerSample}LE`,
    mimeType: "audio/wav",
    channels,
    sampleRate,
    bitsPerSample,
  };
}

export function inspectFlacStreamInfo(streamInfo: Uint8Array): AudioFileInspection | undefined {
  if (streamInfo.length !== 34) return undefined;
  const sampleRate = (streamInfo[10] << 12) | (streamInfo[11] << 4) | (streamInfo[12] >> 4);
  const channels = ((streamInfo[12] >> 1) & 7) + 1;
  const bitsPerSample = ((streamInfo[12] & 1) << 4 | (streamInfo[13] >> 4)) + 1;
  const totalSamples = (streamInfo[13] & 15) * 2 ** 32
    + streamInfo[14] * 2 ** 24 + streamInfo[15] * 2 ** 16 + streamInfo[16] * 2 ** 8 + streamInfo[17];
  if (![16, 24].includes(bitsPerSample) || channels > 2 || !sampleRate || sampleRate > 192_000 || !totalSamples) return undefined;
  return { container: "FLAC", codec: "FLAC", mimeType: "audio/flac", channels, sampleRate, bitsPerSample };
}

export { MAX_CHUNKS as MAX_FLAC_METADATA_BLOCKS };

function adtsFrame(bytes: Uint8Array, offset: number) {
  if (offset + 7 > bytes.length || bytes[offset] !== 0xff || (bytes[offset + 1] & 0xf6) !== 0xf0) return undefined;
  const profile = (bytes[offset + 2] >> 6) & 0x03;
  const sampleRateIndex = (bytes[offset + 2] >> 2) & 0x0f;
  const sampleRates = [96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350];
  const channels = ((bytes[offset + 2] & 1) << 2) | (bytes[offset + 3] >> 6);
  const length = ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >> 5);
  const sampleRate = sampleRates[sampleRateIndex];
  if (profile !== 1 || !sampleRate || channels < 1 || channels > 2 || length < 7) return undefined;
  return { channels, length, sampleRate };
}

export function inspectAdts(bytes: Uint8Array): AudioFileInspection | undefined {
  const first = adtsFrame(bytes, 0);
  const second = first && adtsFrame(bytes, first.length);
  if (!first || !second || first.channels !== second.channels || first.sampleRate !== second.sampleRate) return undefined;
  return { container: "ADTS", codec: "AAC-LC", mimeType: "audio/aac", channels: first.channels, sampleRate: first.sampleRate };
}
