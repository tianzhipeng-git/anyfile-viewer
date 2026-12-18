import type { BinarySource } from "@anyfile/viewer-protocol";
import {
  BoundedBinaryReader,
  decodeUtf8,
  DEFAULT_METADATA_IO_BUDGET_BYTES,
  estimateBitrate,
  readAscii,
  readUint16BE,
  readUint16LE,
  readUint32BE,
  readUint32LE,
  sanitizeText,
} from "./io";
import { parseRiffInfoList } from "./legacy-audio";
import type { MediaExtraction, MediaTagEntry, MediaTrackInfo } from "./types";

const AVI_AUDIO_CODECS: Record<number, string> = {
  0x0001: "pcm",
  0x0002: "adpcm_ms",
  0x0011: "adpcm_ima_wav",
  0x0055: "mp3",
  0x00ff: "aac",
  0x2000: "ac3",
};

export async function extractAvi(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 12) return null;
  const reader = new BoundedBinaryReader(source, signal, DEFAULT_METADATA_IO_BUDGET_BYTES);
  const head = await reader.read(0, 12);
  if (readAscii(head, 0, 4) !== "RIFF" || readAscii(head, 8, 4) !== "AVI ") return null;

  let microSecPerFrame = 0;
  let totalFrames = 0;
  const tracks: MediaTrackInfo[] = [];
  const tags: MediaTagEntry[] = [];

  const parseList = async (start: number, end: number, kind: "root" | "hdrl" | "strl") => {
    let strh: Uint8Array | null = null;
    let strf: Uint8Array | null = null;
    let pos = start;
    for (let i = 0; i < 256 && pos + 8 <= end; i += 1) {
      const chunk = await reader.read(pos, 8);
      const id = readAscii(chunk, 0, 4);
      const size = readUint32LE(chunk, 4);
      const dataStart = pos + 8;
      const dataEnd = Math.min(end, dataStart + size);
      if (id === "LIST" && size >= 4) {
        const listType = readAscii(await reader.read(dataStart, 4), 0, 4);
        if (kind === "root" && listType === "hdrl") {
          await parseList(dataStart + 4, dataEnd, "hdrl");
        } else if (kind === "hdrl" && listType === "strl") {
          await parseList(dataStart + 4, dataEnd, "strl");
        } else if (kind === "root" && listType === "INFO" && size <= 64 * 1024) {
          const infoBytes = await reader.read(dataStart + 4, size - 4);
          tags.push(...parseRiffInfoList(infoBytes, 0, infoBytes.byteLength));
        }
      } else if (id === "avih" && kind === "hdrl" && size >= 56) {
        const avih = await reader.read(dataStart, 56);
        microSecPerFrame = readUint32LE(avih, 0);
        totalFrames = readUint32LE(avih, 16);
      } else if (id === "strh" && kind === "strl" && size >= 56) {
        strh = await reader.read(dataStart, 56);
      } else if (id === "strf" && kind === "strl" && size >= 16) {
        strf = await reader.read(dataStart, Math.min(size, 64));
      }
      pos = dataStart + size + (size & 1);
      if (pos <= dataStart) break;
    }

    if (kind === "strl" && strh) {
      const fccType = readAscii(strh, 0, 4);
      const fccHandler = readAscii(strh, 4, 4).trim();
      const scale = readUint32LE(strh, 20);
      const rate = readUint32LE(strh, 24);
      const fps = scale > 0 && rate > 0 ? Math.round((rate / scale) * 1000) / 1000 : undefined;

      if (fccType === "vids" && strf && strf.byteLength >= 40) {
        const width = readUint32LE(strf, 4);
        const height = Math.abs(new DataView(strf.buffer, strf.byteOffset + 8, 4).getInt32(0, true));
        const codec = readAscii(strf, 16, 4).trim().toLowerCase() || fccHandler.toLowerCase() || "unknown";
        tracks.push({
          index: tracks.length + 1,
          kind: "video",
          codec,
          width: width || undefined,
          height: height || undefined,
          frameRate: fps,
        });
      } else if (fccType === "auds" && strf && strf.byteLength >= 16) {
        const tag = readUint16LE(strf, 0);
        const channels = readUint16LE(strf, 2);
        const sampleRate = readUint32LE(strf, 4);
        const avgBytes = readUint32LE(strf, 8);
        tracks.push({
          index: tracks.length + 1,
          kind: "audio",
          codec: AVI_AUDIO_CODECS[tag] ?? `0x${tag.toString(16)}`,
          channels: channels || undefined,
          sampleRate: sampleRate || undefined,
          bitrateBps: avgBytes > 0 ? avgBytes * 8 : undefined,
        });
      } else if (fccType === "txts") {
        tracks.push({
          index: tracks.length + 1,
          kind: "subtitle",
          codec: fccHandler || "txts",
          subtitleFormat: "unknown",
          textExtractable: false,
        });
      }
    }
  };

  await parseList(12, source.size, "root");
  if (tracks.length === 0) return null;

  let durationSeconds: number | null = null;
  if (microSecPerFrame > 0 && totalFrames > 0) {
    durationSeconds = Math.round(((microSecPerFrame * totalFrames) / 1e6) * 1000) / 1000;
  }
  return {
    container: "AVI",
    mimeType: "video/x-msvideo",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds),
    tracks,
    tags,
    attachments: [],
    subtitles: [],
  };
}

const MPEG2_FRAME_RATES: Record<number, number> = {
  1: 23.976,
  2: 24,
  3: 25,
  4: 29.97,
  5: 30,
  6: 50,
  7: 59.94,
  8: 60,
};
const MPEG_AUDIO_RATES = [44100, 48000, 32000];
const AC3_RATES = [48000, 44100, 32000];

function readMpeg2Scr(bytes: Uint8Array, offset: number): number | null {
  if (offset + 10 > bytes.byteLength) return null;
  if ((bytes[offset + 4]! & 0xc0) !== 0x40) return null;
  const b0 = bytes[offset + 4]!;
  const b1 = bytes[offset + 5]!;
  const b2 = bytes[offset + 6]!;
  const b3 = bytes[offset + 7]!;
  const b4 = bytes[offset + 8]!;
  const scrBase =
    ((b0 & 0x38) >>> 3) * 2 ** 30 +
    ((b0 & 0x03) << 28) +
    (b1 << 20) +
    ((b2 & 0xf8) << 12) +
    ((b2 & 0x03) << 13) +
    (b3 << 5) +
    ((b4 & 0xf8) >>> 3);
  return scrBase / 90_000;
}

export async function extractMpegPs(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 64) return null;
  const reader = new BoundedBinaryReader(source, signal, 256 * 1024);
  const headLen = Math.min(source.size, 128 * 1024);
  const bytes = await reader.read(0, headLen);
  if (bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 1 || bytes[3] !== 0xba) return null;

  let video: { width: number; height: number; frameRate?: number } | null = null;
  let audio: { codec: "ac3" | "mp2"; channels: number; sampleRate: number } | null = null;
  const firstScr = readMpeg2Scr(bytes, 0);

  let offset = 0;
  for (let packets = 0; packets < 256 && offset + 6 <= headLen; packets += 1) {
    if (bytes[offset] !== 0 || bytes[offset + 1] !== 0 || bytes[offset + 2] !== 1) break;
    const id = bytes[offset + 3]!;
    if (id === 0xb9) break;
    if (id === 0xba) {
      if ((bytes[offset + 4]! & 0xc0) === 0x40) offset += 14;
      else if ((bytes[offset + 4]! & 0xf0) === 0x20) {
        offset += 12;
        while (offset < headLen && bytes[offset] === 0xff) offset += 1;
      } else break;
      continue;
    }
    const size = readUint16BE(bytes, offset + 4);
    if (!size) break;
    const payload = offset + 6;
    const end = Math.min(payload + size, headLen);

    if (id >= 0xe0 && id <= 0xef && !video) {
      for (let i = payload; i + 8 <= Math.min(end, payload + 4096); i += 1) {
        if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1 && bytes[i + 3] === 0xb3) {
          const width = (bytes[i + 4]! << 4) | (bytes[i + 5]! >> 4);
          const height = ((bytes[i + 5]! & 0x0f) << 8) | bytes[i + 6]!;
          const fpsCode = bytes[i + 7]! & 0x0f;
          if (width > 0 && height > 0) {
            video = { width, height, frameRate: MPEG2_FRAME_RATES[fpsCode] };
            break;
          }
        }
      }
    } else if (id >= 0xc0 && id <= 0xdf && !audio) {
      for (let i = payload; i + 4 <= Math.min(end, payload + 4096); i += 1) {
        if (bytes[i] === 0xff && (bytes[i + 1]! & 0xfe) === 0xfc) {
          const rateIdx = (bytes[i + 2]! >> 2) & 3;
          if ((bytes[i + 2]! >> 4) !== 0x0f && rateIdx < 3) {
            audio = { codec: "mp2", channels: (bytes[i + 3]! >> 6) === 3 ? 1 : 2, sampleRate: MPEG_AUDIO_RATES[rateIdx]! };
            break;
          }
        }
      }
    } else if (id === 0xbd && !audio) {
      for (let i = payload; i + 8 <= Math.min(end, payload + 4096); i += 1) {
        if (bytes[i] === 0x0b && bytes[i + 1] === 0x77) {
          const fscod = bytes[i + 4]! >> 6;
          const acmod = bytes[i + 6]! >> 5;
          if (fscod < 3 && (bytes[i + 4]! & 0x3f) <= 37 && acmod <= 2) {
            audio = { codec: "ac3", channels: acmod === 1 ? 1 : 2, sampleRate: AC3_RATES[fscod]! };
            break;
          }
        }
      }
    }
    offset = payload + size;
  }

  if (!video) return null;

  // Estimate duration from last MPEG-2 pack SCR in tail 64 KiB
  let durationSeconds: number | null = null;
  if (firstScr !== null && source.size > 64) {
    const tailLen = Math.min(source.size, 64 * 1024);
    const tail = await reader.read(source.size - tailLen, tailLen);
    for (let i = tail.byteLength - 14; i >= 0; i -= 1) {
      if (tail[i] === 0 && tail[i + 1] === 0 && tail[i + 2] === 1 && tail[i + 3] === 0xba) {
        const lastScr = readMpeg2Scr(tail, i);
        if (lastScr !== null && lastScr > firstScr) {
          durationSeconds = Math.round((lastScr - firstScr) * 1000) / 1000;
          break;
        }
      }
    }
  }

  const tracks: MediaTrackInfo[] = [
    {
      index: 1,
      kind: "video",
      codec: "mpeg2video",
      width: video.width,
      height: video.height,
      frameRate: video.frameRate,
    },
  ];
  if (audio) {
    tracks.push({
      index: 2,
      kind: "audio",
      codec: audio.codec,
      channels: audio.channels,
      sampleRate: audio.sampleRate,
    });
  }

  return {
    container: "MPEG-PS",
    mimeType: "video/mpeg",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds),
    tracks,
    tags: [],
    attachments: [],
    subtitles: [],
  };
}

const FLV_VIDEO_CODECS: Record<number, string> = {
  2: "flv1",
  3: "flashsv",
  4: "vp6f",
  5: "vp6a",
  6: "flashsv2",
  7: "h264",
};
const FLV_AUDIO_CODECS: Record<number, string> = {
  0: "pcm",
  1: "adpcm_swf",
  2: "mp3",
  3: "pcm_le",
  6: "nellymoser",
  10: "aac",
  11: "speex",
};

interface FlvAmfMeta {
  readonly numbers: Record<string, number>;
  readonly booleans: Record<string, boolean>;
  readonly strings: Record<string, string>;
}

function parseFlvAmf0(bytes: Uint8Array, start: number, end: number): FlvAmfMeta | null {
  let offset = start;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readStr = () => {
    if (offset + 2 > end) throw new Error("EOF");
    const len = readUint16BE(bytes, offset);
    offset += 2;
    if (offset + len > end) throw new Error("EOF");
    const s = decodeUtf8(bytes.subarray(offset, offset + len));
    offset += len;
    return s;
  };
  try {
    if (bytes[offset++] !== 0x02) return null;
    if (readStr() !== "onMetaData") return null;
    const marker = bytes[offset++];
    if (marker !== 0x08 && marker !== 0x03) return null;
    if (marker === 0x08) offset += 4;
    const numbers: Record<string, number> = {};
    const booleans: Record<string, boolean> = {};
    const strings: Record<string, string> = {};
    while (offset + 3 <= end) {
      if (bytes[offset] === 0 && bytes[offset + 1] === 0 && bytes[offset + 2] === 0x09) break;
      const key = readStr();
      const type = bytes[offset++];
      if (type === 0x00 && offset + 8 <= end) {
        numbers[key] = view.getFloat64(offset, false);
        offset += 8;
      } else if (type === 0x01 && offset < end) {
        booleans[key] = bytes[offset++] !== 0;
      } else if (type === 0x02) {
        const val = sanitizeText(readStr());
        if (val) strings[key] = val;
      } else if (type === 0x05 || type === 0x06) {
        // null / undefined
      } else if (type === 0x0b && offset + 10 <= end) {
        offset += 10;
      } else {
        break;
      }
    }
    return { numbers, booleans, strings };
  } catch {
    return null;
  }
}

export async function extractFlv(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 13) return null;
  const reader = new BoundedBinaryReader(source, signal, 64 * 1024);
  const len = Math.min(source.size, 64 * 1024);
  const bytes = await reader.read(0, len);
  if (bytes[0] !== 0x46 || bytes[1] !== 0x4c || bytes[2] !== 0x56 || bytes[3] !== 0x01) return null;

  const hasVideo = Boolean(bytes[4]! & 0x01);
  const hasAudio = Boolean(bytes[4]! & 0x04);
  const dataOffset = readUint32BE(bytes, 5);
  if (dataOffset < 9 || dataOffset + 4 > len) return null;

  let meta: FlvAmfMeta | null = null;
  let videoId = -1;
  let audioId = -1;
  let offset = dataOffset + 4;
  for (let i = 0; i < 64 && offset + 11 <= len; i += 1) {
    const type = bytes[offset]!;
    const size = (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const payload = offset + 11;
    const end = payload + size;
    if (end > len) break;
    if (type === 18 && !meta) meta = parseFlvAmf0(bytes, payload, end);
    else if (type === 9 && videoId < 0 && payload < end) videoId = bytes[payload]! & 0x0f;
    else if (type === 8 && audioId < 0 && payload < end) audioId = (bytes[payload]! >> 4) & 0x0f;
    if (meta && (!hasVideo || videoId >= 0) && (!hasAudio || audioId >= 0)) break;
    offset = end + 4;
  }

  const tracks: MediaTrackInfo[] = [];
  if (hasVideo) {
    const cid = videoId >= 0 ? videoId : meta?.numbers.videocodecid;
    const codec = cid !== undefined ? (FLV_VIDEO_CODECS[cid] ?? `id:${cid}`) : "unknown";
    tracks.push({
      index: tracks.length + 1,
      kind: "video",
      codec,
      width: meta?.numbers.width || undefined,
      height: meta?.numbers.height || undefined,
      frameRate: meta?.numbers.framerate ? Math.round(meta.numbers.framerate * 1000) / 1000 : undefined,
      bitrateBps: meta?.numbers.videodatarate ? Math.round(meta.numbers.videodatarate * 1000) : undefined,
    });
  }
  if (hasAudio) {
    const cid = audioId >= 0 ? audioId : meta?.numbers.audiocodecid;
    const codec = cid !== undefined ? (FLV_AUDIO_CODECS[cid] ?? `id:${cid}`) : "unknown";
    tracks.push({
      index: tracks.length + 1,
      kind: "audio",
      codec,
      channels: meta?.booleans.stereo === false ? 1 : 2,
      sampleRate: meta?.numbers.audiosamplerate || undefined,
      bitrateBps: meta?.numbers.audiodatarate ? Math.round(meta.numbers.audiodatarate * 1000) : undefined,
    });
  }
  if (tracks.length === 0) return null;

  const durationSeconds = meta?.numbers.duration && Number.isFinite(meta.numbers.duration) && meta.numbers.duration > 0
    ? Math.round(meta.numbers.duration * 1000) / 1000
    : null;
  const tags: MediaTagEntry[] = meta
    ? Object.entries(meta.strings).map(([key, value]) => ({ key, value }))
    : [];

  return {
    container: "FLV",
    mimeType: "video/x-flv",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds),
    tracks,
    tags,
    attachments: [],
    subtitles: [],
  };
}
