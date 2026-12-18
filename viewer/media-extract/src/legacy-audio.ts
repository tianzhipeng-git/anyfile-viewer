import type { BinarySource } from "@anyfile/viewer-protocol";
import {
  BoundedBinaryReader,
  decodeLatin1,
  decodeUtf8,
  DEFAULT_METADATA_IO_BUDGET_BYTES,
  estimateBitrate,
  readAscii,
  readUint16BE,
  readUint16LE,
  readUint32BE,
  readUint32LE,
  readUint64BE,
  readUint64LE,
  sanitizeText,
} from "./io";
import type { MediaExtraction, MediaTagEntry, MediaTrackInfo } from "./types";

const RIFF_INFO_KEYS: Record<string, string> = {
  INAM: "title",
  IART: "artist",
  IPRD: "album",
  ICRD: "date",
  IGNR: "genre",
  ICMT: "comment",
  ISFT: "encoder",
  ICOP: "copyright",
};

export function parseRiffInfoList(bytes: Uint8Array, start: number, end: number): MediaTagEntry[] {
  const tags: MediaTagEntry[] = [];
  let pos = start;
  while (pos + 8 <= end && tags.length < 64) {
    const id = readAscii(bytes, pos, 4);
    const size = readUint32LE(bytes, pos + 4);
    const dataStart = pos + 8;
    const dataEnd = Math.min(end, dataStart + size);
    const value = sanitizeText(decodeLatin1(bytes.subarray(dataStart, dataEnd)));
    if (value) {
      tags.push({ key: RIFF_INFO_KEYS[id] ?? id, value });
    }
    pos = dataStart + size + (size & 1);
    if (pos <= dataStart) break;
  }
  return tags;
}

export async function extractAiff(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 12) return null;
  const reader = new BoundedBinaryReader(source, signal, DEFAULT_METADATA_IO_BUDGET_BYTES);
  const head = await reader.read(0, 12);
  const kind = readAscii(head, 8, 4);
  if (readAscii(head, 0, 4) !== "FORM" || (kind !== "AIFF" && kind !== "AIFC")) return null;

  let codec = "";
  let channels = 0;
  let sampleRate = 0;
  let bitDepth = 0;
  let durationSeconds: number | null = null;
  const tags: MediaTagEntry[] = [];
  const TAG_CHUNKS: Record<string, string> = { NAME: "title", AUTH: "artist", ANNO: "comment", "(c) ": "copyright" };

  let pos = 12;
  for (let i = 0; i < 128 && pos + 8 <= source.size; i += 1) {
    const chunk = await reader.read(pos, 8);
    const id = readAscii(chunk, 0, 4);
    const size = readUint32BE(chunk, 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > source.size) break;

    if (id === "COMM" && size >= 18) {
      const comm = await reader.read(dataStart, Math.min(size, 26));
      channels = readUint16BE(comm, 0);
      const frames = readUint32BE(comm, 2);
      bitDepth = readUint16BE(comm, 6);
      const exponent = readUint16BE(comm, 8);
      const mantissa = readUint32BE(comm, 10) * 2 ** 32 + readUint32BE(comm, 14);
      sampleRate = Math.round(mantissa * 2 ** (exponent - 16383 - 63));
      const comp = kind === "AIFC" && comm.byteLength >= 22 ? readAscii(comm, 18, 4).toLowerCase() : "none";
      if (comp === "none") codec = `pcm_s${bitDepth}be`;
      else if (comp === "fl32") codec = "pcm_f32be";
      else if (comp === "sowt") codec = `pcm_s${bitDepth}le`;
      else codec = comp;
      if (sampleRate > 0 && frames > 0) {
        durationSeconds = Math.round((frames / sampleRate) * 1000) / 1000;
      }
    } else if (TAG_CHUNKS[id] && size > 0 && size <= 4096) {
      const raw = await reader.read(dataStart, size);
      const val = sanitizeText(decodeLatin1(raw));
      if (val) tags.push({ key: TAG_CHUNKS[id]!, value: val });
    }
    pos = dataEnd + (size & 1);
  }

  if (!codec || !channels || !sampleRate) return null;
  const track: MediaTrackInfo = {
    index: 1,
    kind: "audio",
    codec,
    channels,
    sampleRate,
    bitDepth: bitDepth || undefined,
  };
  return {
    container: kind,
    mimeType: "audio/aiff",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds),
    tracks: [track],
    tags,
    attachments: [],
    subtitles: [],
  };
}

export async function extractWaveAdpcm(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 12) return null;
  const reader = new BoundedBinaryReader(source, signal, DEFAULT_METADATA_IO_BUDGET_BYTES);
  const head = await reader.read(0, 12);
  if (readAscii(head, 0, 4) !== "RIFF" || readAscii(head, 8, 4) !== "WAVE") return null;

  let formatTag = 0;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataBytes: number | null = null;
  const tags: MediaTagEntry[] = [];

  let pos = 12;
  for (let i = 0; i < 128 && pos + 8 <= source.size; i += 1) {
    const chunk = await reader.read(pos, 8);
    const id = readAscii(chunk, 0, 4);
    const size = readUint32LE(chunk, 4);
    const dataStart = pos + 8;
    if (id === "fmt " && size >= 16) {
      const fmt = await reader.read(dataStart, Math.min(size, 40));
      formatTag = readUint16LE(fmt, 0);
      channels = readUint16LE(fmt, 2);
      sampleRate = readUint32LE(fmt, 4);
      byteRate = readUint32LE(fmt, 8);
      blockAlign = readUint16LE(fmt, 12);
      bitsPerSample = readUint16LE(fmt, 14);
    } else if (id === "data") {
      dataBytes = size;
    } else if (id === "LIST" && size >= 4 && size <= 64 * 1024) {
      const listBytes = await reader.read(dataStart, size);
      if (readAscii(listBytes, 0, 4) === "INFO") {
        tags.push(...parseRiffInfoList(listBytes, 4, listBytes.byteLength));
      }
    }
    pos = dataStart + size + (size & 1);
    if (pos <= dataStart) break;
  }

  if ((formatTag !== 2 && formatTag !== 17) || !channels || !sampleRate) return null;
  const codec = formatTag === 17 ? "adpcm_ima_wav" : "adpcm_ms";
  let durationSeconds: number | null = null;
  if (dataBytes !== null && blockAlign > 0) {
    const samplesPerBlock =
      ((formatTag === 17 ? (blockAlign - 4 * channels) * 2 : (blockAlign - 7 * channels) * 2) / channels) + 1;
    const blocks = Math.floor(dataBytes / blockAlign);
    if (samplesPerBlock > 0 && blocks > 0) {
      durationSeconds = Math.round(((blocks * samplesPerBlock) / sampleRate) * 1000) / 1000;
    }
  }
  if (durationSeconds === null && dataBytes !== null && byteRate > 0) {
    durationSeconds = Math.round((dataBytes / byteRate) * 1000) / 1000;
  }

  return {
    container: "WAVE",
    mimeType: "audio/wav",
    durationSeconds,
    bitrateBps: byteRate > 0 ? byteRate * 8 : estimateBitrate(source.size, durationSeconds),
    tracks: [
      {
        index: 1,
        kind: "audio",
        codec,
        channels,
        sampleRate,
        bitDepth: bitsPerSample || undefined,
      },
    ],
    tags,
    attachments: [],
    subtitles: [],
  };
}

export async function extractM4aAlac(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 16) return null;
  const reader = new BoundedBinaryReader(source, signal, DEFAULT_METADATA_IO_BUDGET_BYTES);
  let moovOffset = -1;
  let moovSize = 0;
  let pos = 0;
  for (let i = 0; i < 256 && pos + 8 <= source.size; i += 1) {
    const head = await reader.read(pos, Math.min(16, source.size - pos));
    if (head.byteLength < 8) break;
    let size = readUint32BE(head, 0);
    const type = readAscii(head, 4, 4);
    let hdr = 8;
    if (size === 1) {
      if (head.byteLength < 16) break;
      size = readUint64BE(head, 8);
      hdr = 16;
    } else if (size === 0) {
      size = source.size - pos;
    }
    if (size < hdr || pos + size > source.size) break;
    if (type === "moov") {
      moovOffset = pos + hdr;
      moovSize = size - hdr;
      break;
    }
    pos += size;
  }
  if (moovOffset < 0 || moovSize <= 0 || moovSize > 2 * 1024 * 1024) return null;
  const moov = await reader.read(moovOffset, moovSize);

  let hasAlac = false;
  let channels = 0;
  let sampleRate = 0;
  let bitDepth = 0;
  let durationSeconds: number | null = null;
  const tags: MediaTagEntry[] = [];

  const walk = (start: number, end: number) => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = readUint32BE(moov, offset);
      const type = readAscii(moov, offset + 4, 4);
      let payload = offset + 8;
      if (size === 1) {
        if (offset + 16 > end) break;
        size = readUint64BE(moov, offset + 8);
        payload = offset + 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < payload - offset || offset + size > end) break;
      const boxEnd = offset + size;

      if (type === "trak" || type === "mdia" || type === "minf" || type === "stbl" || type === "udta") {
        walk(payload, boxEnd);
      } else if (type === "meta" && payload + 4 <= boxEnd) {
        walk(payload + 4, boxEnd);
      } else if (type === "ilst") {
        parseIlstTags(moov, payload, boxEnd, tags);
      } else if (type === "mdhd" && payload + 20 <= boxEnd) {
        const version = moov[payload]!;
        const tsOff = payload + (version === 1 ? 20 : 12);
        if (version === 1 && tsOff + 12 <= boxEnd) {
          const ts = readUint32BE(moov, tsOff);
          const dur = readUint64BE(moov, tsOff + 4);
          if (ts > 0 && dur > 0) durationSeconds = Math.round((dur / ts) * 1000) / 1000;
        } else if (tsOff + 8 <= boxEnd) {
          const ts = readUint32BE(moov, tsOff);
          const dur = readUint32BE(moov, tsOff + 4);
          if (ts > 0 && dur > 0) durationSeconds = Math.round((dur / ts) * 1000) / 1000;
        }
      } else if (type === "stsd" && payload + 16 <= boxEnd) {
        const entrySize = readUint32BE(moov, payload + 8);
        const entryType = readAscii(moov, payload + 12, 4);
        if (entryType === "alac" && payload + 8 + entrySize <= boxEnd && entrySize >= 24) {
          const cfgStart = payload + 8 + entrySize - 24;
          bitDepth = moov[cfgStart + 5]!;
          channels = moov[cfgStart + 9]!;
          sampleRate = readUint32BE(moov, cfgStart + 20);
          hasAlac = true;
        }
      }
      offset = boxEnd;
    }
  };
  walk(0, moov.byteLength);

  if (!hasAlac || !channels || !sampleRate) return null;
  return {
    container: "MP4",
    mimeType: "audio/mp4",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds),
    tracks: [
      {
        index: 1,
        kind: "audio",
        codec: "alac",
        channels,
        sampleRate,
        bitDepth: bitDepth || undefined,
      },
    ],
    tags,
    attachments: [],
    subtitles: [],
  };
}

const ILST_KEY_MAP: Record<string, string> = {
  "\u00a9nam": "title",
  "\u00a9ART": "artist",
  "\u00a9alb": "album",
  aART: "albumArtist",
  "\u00a9day": "date",
  "\u00a9gen": "genre",
  "\u00a9cmt": "comment",
  "\u00a9too": "encoder",
};

function parseIlstTags(bytes: Uint8Array, start: number, end: number, tags: MediaTagEntry[]) {
  let offset = start;
  while (offset + 8 <= end && tags.length < 64) {
    const size = readUint32BE(bytes, offset);
    const key = readAscii(bytes, offset + 4, 4);
    if (size < 8 || offset + size > end) break;
    const mapped = ILST_KEY_MAP[key];
    if (mapped) {
      let inner = offset + 8;
      while (inner + 16 <= offset + size) {
        const dSize = readUint32BE(bytes, inner);
        const dType = readAscii(bytes, inner + 4, 4);
        if (dSize < 16 || inner + dSize > offset + size) break;
        if (dType === "data") {
          const value = sanitizeText(decodeUtf8(bytes.subarray(inner + 16, inner + dSize)));
          if (value) tags.push({ key: mapped, value });
        }
        inner += dSize;
      }
    }
    offset += size;
  }
}

// ASF GUIDs
const ASF_HEADER = "3026b2758e66cf11a6d900aa0062ce6c";
const ASF_FILE_PROPS = "a1dcab8c47a9cf118ee400c00c205365";
const ASF_STREAM_PROPS = "9107dcb7b7a9cf118ee600c00c205365";
const ASF_CONTENT_DESC = "3326b2758e66cf11a6d900aa0062ce6c";
const ASF_VIDEO_MEDIA = "c0ef19bc4d5bcf11a8fd00805f5c442b";
const ASF_AUDIO_MEDIA = "409e69f84d5bcf11a8fd00805f5c442b";

const ASF_AUDIO_CODECS: Record<number, string> = {
  0x0160: "wmav1",
  0x0161: "wmav2",
  0x0162: "wmapro",
  0x0163: "wmalossless",
  0x0055: "mp3",
  0x0001: "pcm",
};

function readGuidHex(bytes: Uint8Array, offset: number): string {
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    out += bytes[offset + i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function decodeUtf16LeZ(bytes: Uint8Array): string {
  if (bytes.byteLength < 2) return "";
  return sanitizeText(new TextDecoder("utf-16le").decode(bytes));
}

export async function extractAsf(source: BinarySource, signal: AbortSignal): Promise<MediaExtraction | null> {
  if (source.size < 54) return null;
  const reader = new BoundedBinaryReader(source, signal, 256 * 1024);
  const head = await reader.read(0, 30);
  if (readGuidHex(head, 0) !== ASF_HEADER) return null;
  const headerSize = readUint64LE(head, 16);
  const objectCount = readUint32LE(head, 24);
  if (headerSize < 54 || headerSize > Math.min(source.size, 256 * 1024) || objectCount === 0 || objectCount > 128) {
    return null;
  }

  const body = await reader.read(30, headerSize - 30);
  let durationSeconds: number | null = null;
  let maxBitrateBps: number | null = null;
  const tracks: MediaTrackInfo[] = [];
  const tags: MediaTagEntry[] = [];

  let offset = 0;
  for (let i = 0; i < objectCount && offset + 24 <= body.byteLength; i += 1) {
    const objGuid = readGuidHex(body, offset);
    const objSize = readUint64LE(body, offset + 16);
    if (objSize < 24 || offset + objSize > body.byteLength) break;

    if (objGuid === ASF_FILE_PROPS && objSize >= 104) {
      const playDuration100ns = readUint64LE(body, offset + 64);
      const prerollMs = readUint64LE(body, offset + 80);
      const maxRate = readUint32LE(body, offset + 100);
      const dur = playDuration100ns / 1e7 - prerollMs / 1000;
      if (Number.isFinite(dur) && dur > 0) durationSeconds = Math.round(dur * 1000) / 1000;
      if (maxRate > 0) maxBitrateBps = maxRate;
    } else if (objGuid === ASF_CONTENT_DESC && objSize >= 34) {
      const titleLen = readUint16LE(body, offset + 24);
      const authorLen = readUint16LE(body, offset + 26);
      const copyLen = readUint16LE(body, offset + 28);
      const descLen = readUint16LE(body, offset + 30);
      let cursor = offset + 34;
      const fields: [string, number][] = [
        ["title", titleLen],
        ["artist", authorLen],
        ["copyright", copyLen],
        ["description", descLen],
      ];
      for (const [k, len] of fields) {
        if (len > 0 && cursor + len <= offset + objSize) {
          const text = decodeUtf16LeZ(body.subarray(cursor, cursor + len));
          if (text) tags.push({ key: k, value: text });
        }
        cursor += len;
      }
    } else if (objGuid === ASF_STREAM_PROPS && objSize >= 78) {
      const streamType = readGuidHex(body, offset + 24);
      const specificLen = readUint32LE(body, offset + 64);
      const flags = readUint16LE(body, offset + 72);
      const streamNum = flags & 0x7f;
      const start = offset + 78;
      if (start + specificLen <= offset + objSize) {
        if (streamType === ASF_VIDEO_MEDIA && specificLen >= 40) {
          const bmpOff = specificLen >= 51 && readUint32LE(body, start + 11) >= 40 ? 11 : 0;
          if (bmpOff + 20 <= specificLen) {
            const width = readUint32LE(body, start + bmpOff + 4);
            const height = Math.abs(new DataView(body.buffer, body.byteOffset + start + bmpOff + 8, 4).getInt32(0, true));
            const fourcc = readAscii(body, start + bmpOff + 16, 4).toLowerCase();
            tracks.push({
              index: tracks.length + 1,
              trackId: streamNum || undefined,
              kind: "video",
              codec: fourcc || "unknown",
              width: width || undefined,
              height: height || undefined,
            });
          }
        } else if (streamType === ASF_AUDIO_MEDIA && specificLen >= 18) {
          const tag = readUint16LE(body, start);
          const channels = readUint16LE(body, start + 2);
          const sampleRate = readUint32LE(body, start + 4);
          const avgBytes = readUint32LE(body, start + 8);
          tracks.push({
            index: tracks.length + 1,
            trackId: streamNum || undefined,
            kind: "audio",
            codec: ASF_AUDIO_CODECS[tag] ?? `0x${tag.toString(16)}`,
            channels: channels || undefined,
            sampleRate: sampleRate || undefined,
            bitrateBps: avgBytes > 0 ? avgBytes * 8 : undefined,
          });
        }
      }
    }
    offset += objSize;
  }

  if (tracks.length === 0) return null;
  const hasVideo = tracks.some((t) => t.kind === "video");
  return {
    container: "ASF",
    mimeType: hasVideo ? "video/x-ms-wmv" : "audio/x-ms-wma",
    durationSeconds,
    bitrateBps: estimateBitrate(source.size, durationSeconds) ?? maxBitrateBps,
    tracks,
    tags,
    attachments: [],
    subtitles: [],
  };
}
