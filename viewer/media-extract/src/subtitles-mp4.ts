import type { BinarySource } from "@anyfile/viewer-protocol";
import {
  BoundedBinaryReader,
  BudgetExceededError,
  decodeUtf8,
  MAX_SUBTITLE_CUES,
  MAX_SUBTITLE_TEXT_BYTES,
  normalizeLanguage,
  readAscii,
  readUint16BE,
  readUint32BE,
  readUint64BE,
  sanitizeText,
} from "./io";
import type { SubtitleCue, SubtitleExtractionResult, SubtitleFormat, SubtitleTrackDescriptor } from "./types";

const MAX_MOOV_BYTES = 4 * 1024 * 1024;
const MAX_TOP_BOXES = 256;

interface BoxSlice {
  readonly type: string;
  readonly start: number;
  readonly payload: number;
  readonly end: number;
}

function iterateBoxes(bytes: Uint8Array, start: number, end: number): BoxSlice[] {
  const boxes: BoxSlice[] = [];
  let offset = start;
  while (offset + 8 <= end && boxes.length < 512) {
    let size = readUint32BE(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    let payload = offset + 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = readUint64BE(bytes, offset + 8);
      payload = offset + 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < payload - offset || offset + size > end) break;
    boxes.push({ type, start: offset, payload, end: offset + size });
    offset += size;
  }
  return boxes;
}

function findChildBox(bytes: Uint8Array, start: number, end: number, type: string): BoxSlice | undefined {
  return iterateBoxes(bytes, start, end).find((box) => box.type === type);
}

function decodeIso639Packed(packed: number): string | undefined {
  const c1 = ((packed >> 10) & 0x1f) + 0x60;
  const c2 = ((packed >> 5) & 0x1f) + 0x60;
  const c3 = (packed & 0x1f) + 0x60;
  if (c1 < 0x61 || c1 > 0x7a || c2 < 0x61 || c2 > 0x7a || c3 < 0x61 || c3 > 0x7a) return undefined;
  return normalizeLanguage(String.fromCharCode(c1, c2, c3));
}

function classifyMp4SubtitleCodec(fourcc: string): { format: SubtitleFormat; extractable: boolean } {
  const lower = fourcc.toLowerCase();
  if (lower === "tx3g") return { format: "tx3g", extractable: true };
  if (lower === "text") return { format: "text", extractable: true };
  if (lower === "wvtt") return { format: "webvtt", extractable: true };
  if (lower === "stpp") return { format: "ttml", extractable: true };
  if (lower === "mp4s" || lower === "subp") return { format: "bitmap", extractable: false };
  return { format: "unknown", extractable: false };
}

function decodeTx3gSample(bytes: Uint8Array): string {
  if (bytes.byteLength < 2) return "";
  const textLen = readUint16BE(bytes, 0);
  if (textLen === 0 || 2 + textLen > bytes.byteLength) return "";
  const slice = bytes.subarray(2, 2 + textLen);
  if (slice.byteLength >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
    return sanitizeText(new TextDecoder("utf-16be").decode(slice.subarray(2)));
  }
  if (slice.byteLength >= 2 && slice[0] === 0xff && slice[1] === 0xfe) {
    return sanitizeText(new TextDecoder("utf-16le").decode(slice.subarray(2)));
  }
  return sanitizeText(decodeUtf8(slice));
}

function decodeWvttSample(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (const box of iterateBoxes(bytes, 0, bytes.byteLength)) {
    if (box.type === "vttc") {
      const payl = findChildBox(bytes, box.payload, box.end, "payl");
      if (payl) {
        const text = sanitizeText(decodeUtf8(bytes.subarray(payl.payload, payl.end)));
        if (text) parts.push(text);
      }
    }
  }
  return parts.join("\n");
}

function decodeTtmlSample(bytes: Uint8Array): string {
  const xml = sanitizeText(decodeUtf8(bytes));
  if (!xml) return "";
  return xml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .trim();
}

function decodeMp4SubtitleSample(bytes: Uint8Array, format: SubtitleFormat): string {
  if (format === "tx3g" || format === "text") return decodeTx3gSample(bytes);
  if (format === "webvtt") return decodeWvttSample(bytes);
  if (format === "ttml") return decodeTtmlSample(bytes);
  return "";
}

interface SampleLocation {
  readonly offset: number;
  readonly size: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

function buildSampleLocations(stblBytes: Uint8Array, stblPayload: number, stblEnd: number, timescale: number): SampleLocation[] {
  const stts = findChildBox(stblBytes, stblPayload, stblEnd, "stts");
  const stsc = findChildBox(stblBytes, stblPayload, stblEnd, "stsc");
  const stsz = findChildBox(stblBytes, stblPayload, stblEnd, "stsz");
  const stco = findChildBox(stblBytes, stblPayload, stblEnd, "stco");
  const co64 = findChildBox(stblBytes, stblPayload, stblEnd, "co64");
  if (!stts || !stsc || !stsz || (!stco && !co64) || timescale <= 0) return [];

  // Sample sizes
  if (stsz.payload + 12 > stsz.end) return [];
  const defaultSampleSize = readUint32BE(stblBytes, stsz.payload + 4);
  const sampleCount = Math.min(readUint32BE(stblBytes, stsz.payload + 8), MAX_SUBTITLE_CUES);
  const sampleSizes: number[] = [];
  if (defaultSampleSize > 0) {
    for (let i = 0; i < sampleCount; i += 1) sampleSizes.push(defaultSampleSize);
  } else {
    for (let i = 0; i < sampleCount; i += 1) {
      const pos = stsz.payload + 12 + i * 4;
      if (pos + 4 > stsz.end) break;
      sampleSizes.push(readUint32BE(stblBytes, pos));
    }
  }

  // Sample durations from stts
  const durations: number[] = [];
  if (stts.payload + 8 <= stts.end) {
    const entryCount = readUint32BE(stblBytes, stts.payload + 4);
    for (let i = 0; i < entryCount && durations.length < sampleSizes.length; i += 1) {
      const pos = stts.payload + 8 + i * 8;
      if (pos + 8 > stts.end) break;
      const count = readUint32BE(stblBytes, pos);
      const delta = readUint32BE(stblBytes, pos + 4);
      for (let j = 0; j < count && durations.length < sampleSizes.length; j += 1) {
        durations.push(delta);
      }
    }
  }

  // Chunk offsets
  const chunkOffsets: number[] = [];
  if (co64 && co64.payload + 8 <= co64.end) {
    const count = readUint32BE(stblBytes, co64.payload + 4);
    for (let i = 0; i < count && i < MAX_SUBTITLE_CUES; i += 1) {
      const pos = co64.payload + 8 + i * 8;
      if (pos + 8 > co64.end) break;
      chunkOffsets.push(readUint64BE(stblBytes, pos));
    }
  } else if (stco && stco.payload + 8 <= stco.end) {
    const count = readUint32BE(stblBytes, stco.payload + 4);
    for (let i = 0; i < count && i < MAX_SUBTITLE_CUES; i += 1) {
      const pos = stco.payload + 8 + i * 4;
      if (pos + 4 > stco.end) break;
      chunkOffsets.push(readUint32BE(stblBytes, pos));
    }
  }

  // Sample-to-chunk runs
  interface StscEntry { firstChunk: number; samplesPerChunk: number }
  const stscEntries: StscEntry[] = [];
  if (stsc.payload + 8 <= stsc.end) {
    const count = readUint32BE(stblBytes, stsc.payload + 4);
    for (let i = 0; i < count; i += 1) {
      const pos = stsc.payload + 8 + i * 12;
      if (pos + 12 > stsc.end) break;
      stscEntries.push({
        firstChunk: readUint32BE(stblBytes, pos),
        samplesPerChunk: readUint32BE(stblBytes, pos + 4),
      });
    }
  }

  const locations: SampleLocation[] = [];
  let sampleIdx = 0;
  let currentTicks = 0;
  for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleSizes.length; chunkIdx += 1) {
    const chunkNum = chunkIdx + 1;
    let samplesInChunk = 1;
    for (let e = 0; e < stscEntries.length; e += 1) {
      if (stscEntries[e]!.firstChunk <= chunkNum) {
        samplesInChunk = stscEntries[e]!.samplesPerChunk;
      } else {
        break;
      }
    }
    let byteOffset = chunkOffsets[chunkIdx]!;
    for (let s = 0; s < samplesInChunk && sampleIdx < sampleSizes.length; s += 1) {
      const size = sampleSizes[sampleIdx]!;
      const delta = durations[sampleIdx] ?? 0;
      locations.push({
        offset: byteOffset,
        size,
        startSeconds: currentTicks / timescale,
        endSeconds: (currentTicks + delta) / timescale,
      });
      byteOffset += size;
      currentTicks += delta;
      sampleIdx += 1;
    }
  }
  return locations;
}

export async function discoverIsoBmffSubtitles(
  source: BinarySource,
  signal: AbortSignal,
): Promise<readonly SubtitleTrackDescriptor[]> {
  if (source.size < 16) return [];
  const reader = new BoundedBinaryReader(source, signal, MAX_MOOV_BYTES + 256 * 1024);
  try {
    let moovOffset = -1;
    let moovSize = 0;
    let pos = 0;
    for (let i = 0; i < MAX_TOP_BOXES && pos + 8 <= source.size; i += 1) {
      const head = await reader.read(pos, Math.min(16, source.size - pos));
      if (head.byteLength < 8) break;
      let size = readUint32BE(head, 0);
      const type = readAscii(head, 4, 4);
      let headerLen = 8;
      if (size === 1) {
        if (head.byteLength < 16) break;
        size = readUint64BE(head, 8);
        headerLen = 16;
      } else if (size === 0) {
        size = source.size - pos;
      }
      if (size < headerLen || pos + size > source.size) break;
      if (type === "moov") {
        moovOffset = pos + headerLen;
        moovSize = size - headerLen;
        break;
      }
      pos += size;
    }
    if (moovOffset < 0 || moovSize <= 0 || moovSize > MAX_MOOV_BYTES) return [];

    const moovBytes = await reader.read(moovOffset, moovSize);
    const descriptors: SubtitleTrackDescriptor[] = [];

    for (const trak of iterateBoxes(moovBytes, 0, moovBytes.byteLength)) {
      if (trak.type !== "trak") continue;
      const mdia = findChildBox(moovBytes, trak.payload, trak.end, "mdia");
      if (!mdia) continue;
      const hdlr = findChildBox(moovBytes, mdia.payload, mdia.end, "hdlr");
      if (!hdlr || hdlr.payload + 12 > hdlr.end) continue;
      const handlerType = readAscii(moovBytes, hdlr.payload + 8, 4);
      if (handlerType !== "sbtl" && handlerType !== "text" && handlerType !== "subt") continue;

      const tkhd = findChildBox(moovBytes, trak.payload, trak.end, "tkhd");
      let trackId: number | undefined;
      if (tkhd && tkhd.payload + 20 <= tkhd.end) {
        const version = moovBytes[tkhd.payload]!;
        const idOff = tkhd.payload + (version === 1 ? 20 : 12);
        if (idOff + 4 <= tkhd.end) trackId = readUint32BE(moovBytes, idOff);
      }

      const mdhd = findChildBox(moovBytes, mdia.payload, mdia.end, "mdhd");
      let timescale = 1000;
      let language: string | undefined;
      if (mdhd && mdhd.payload + 24 <= mdhd.end) {
        const version = moovBytes[mdhd.payload]!;
        const tsOff = mdhd.payload + (version === 1 ? 20 : 12);
        const langOff = mdhd.payload + (version === 1 ? 32 : 20);
        if (tsOff + 4 <= mdhd.end) timescale = readUint32BE(moovBytes, tsOff) || 1000;
        if (langOff + 2 <= mdhd.end) language = decodeIso639Packed(readUint16BE(moovBytes, langOff));
      }

      const rawName = hdlr.payload + 24 < hdlr.end
        ? sanitizeText(decodeUtf8(moovBytes.subarray(hdlr.payload + 24, hdlr.end)))
        : "";
      const name = rawName && rawName !== "SubtitleHandler" ? rawName : undefined;

      const minf = findChildBox(moovBytes, mdia.payload, mdia.end, "minf");
      const stbl = minf ? findChildBox(moovBytes, minf.payload, minf.end, "stbl") : undefined;
      const stsd = stbl ? findChildBox(moovBytes, stbl.payload, stbl.end, "stsd") : undefined;
      let fourcc = handlerType;
      if (stsd && stsd.payload + 16 <= stsd.end) {
        fourcc = readAscii(moovBytes, stsd.payload + 12, 4);
      }

      const { format, extractable } = classifyMp4SubtitleCodec(fourcc);
      const samples = stbl ? buildSampleLocations(moovBytes, stbl.payload, stbl.end, timescale) : [];

      descriptors.push({
        subtitleIndex: descriptors.length + 1,
        trackId,
        codec: fourcc,
        subtitleFormat: format,
        textExtractable: extractable,
        language,
        name,
        readCues: async (readSignal): Promise<SubtitleExtractionResult> => {
          if (!extractable) {
            return {
              cues: [],
              truncated: false,
              note: `Subtitle track "${fourcc}" uses a non-text/bitmap format; text extraction is not supported.`,
            };
          }
          const cueReader = new BoundedBinaryReader(source, readSignal, MAX_SUBTITLE_TEXT_BYTES * 2);
          const cues: SubtitleCue[] = [];
          let textBytes = 0;
          let truncated = false;
          try {
            for (const sample of samples) {
              readSignal.throwIfAborted();
              if (sample.size <= 0 || sample.size > 256 * 1024) continue;
              const raw = await cueReader.read(sample.offset, sample.size);
              const text = decodeMp4SubtitleSample(raw, format);
              if (!text) continue;
              textBytes += text.length;
              if (cues.length >= MAX_SUBTITLE_CUES || textBytes > MAX_SUBTITLE_TEXT_BYTES) {
                truncated = true;
                break;
              }
              cues.push({
                index: cues.length + 1,
                startSeconds: sample.startSeconds,
                endSeconds: sample.endSeconds > sample.startSeconds ? sample.endSeconds : null,
                text,
              });
            }
          } catch (error) {
            if (error instanceof BudgetExceededError) truncated = true;
            else throw error;
          }
          return { cues, truncated };
        },
      });
    }
    return descriptors;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof BudgetExceededError) return [];
    return [];
  }
}
