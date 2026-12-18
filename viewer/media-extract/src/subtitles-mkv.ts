import type { BinarySource } from "@anyfile/viewer-protocol";
import {
  BoundedBinaryReader,
  BudgetExceededError,
  decodeUtf8,
  MAX_SUBTITLE_CUES,
  MAX_SUBTITLE_SCAN_BYTES,
  MAX_SUBTITLE_TEXT_BYTES,
  normalizeLanguage,
  sanitizeText,
} from "./io";
import type { SubtitleCue, SubtitleExtractionResult, SubtitleFormat, SubtitleTrackDescriptor } from "./types";

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TITLE = 0x7ba9;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_TRACK_TYPE = 0x83;
const ID_FLAG_DEFAULT = 0x88;
const ID_FLAG_FORCED = 0x55aa;
const ID_NAME = 0x536e;
const ID_LANGUAGE = 0x22b59c;
const ID_LANGUAGE_BCP47 = 0x22b59d;
const ID_CODEC_ID = 0x86;
const ID_CLUSTER = 0x1f43b675;
const ID_CLUSTER_TIMESTAMP = 0xe7;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_BLOCK_DURATION = 0x9b;

const TRACK_TYPE_SUBTITLE = 0x11;
const MAX_HEADER_ELEMENT_BYTES = 2 * 1024 * 1024;
const MAX_TOP_ELEMENTS = 4096;

interface Vint {
  readonly value: number;
  readonly length: number;
  readonly unknown: boolean;
}

function readElementId(bytes: Uint8Array, offset: number): Vint | null {
  if (offset >= bytes.byteLength) return null;
  const first = bytes[offset]!;
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    length += 1;
    mask >>= 1;
  }
  if (length > 4 || offset + length > bytes.byteLength) return null;
  let value = first;
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + bytes[offset + i]!;
  }
  return { value, length, unknown: false };
}

function readVintSize(bytes: Uint8Array, offset: number): Vint | null {
  if (offset >= bytes.byteLength) return null;
  const first = bytes[offset]!;
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    length += 1;
    mask >>= 1;
  }
  if (length > 8 || offset + length > bytes.byteLength) return null;
  const firstVal = first & (mask - 1);
  let value = firstVal;
  let allOnes = firstVal === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const b = bytes[offset + i]!;
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, length, unknown: allOnes };
}

function readUintBE(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i += 1) {
    value = value * 256 + bytes[offset + i]!;
  }
  return value;
}

function classifyMatroskaSubtitleCodec(codecId: string): { format: SubtitleFormat; extractable: boolean } {
  const upper = codecId.toUpperCase();
  if (upper === "S_TEXT/UTF8" || upper === "S_TEXT/ASCII") return { format: "srt", extractable: true };
  if (upper === "S_TEXT/WEBVTT" || upper === "D_WEBVTT/SUBTITLES" || upper === "D_WEBVTT/CAPTIONS") {
    return { format: "webvtt", extractable: true };
  }
  if (upper === "S_TEXT/ASS") return { format: "ass", extractable: true };
  if (upper === "S_TEXT/SSA") return { format: "ssa", extractable: true };
  if (upper.startsWith("S_HDMV/PGS") || upper.startsWith("S_VOBSUB") || upper.startsWith("S_DVBSUB") || upper.startsWith("S_IMAGE/")) {
    return { format: "bitmap", extractable: false };
  }
  if (upper.startsWith("S_TEXT/")) return { format: "text", extractable: true };
  return { format: "unknown", extractable: false };
}

function cleanAssDialoguePayload(raw: string): string {
  // Matroska S_TEXT/ASS / S_TEXT/SSA block format:
  // ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text
  let commaCount = 0;
  let textStart = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === ",") {
      commaCount += 1;
      if (commaCount === 8) {
        textStart = i + 1;
        break;
      }
    }
  }
  const body = commaCount === 8 ? raw.slice(textStart) : raw;
  return body
    .replace(/\{[^}]*\}/g, "")
    .replace(/\\N/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\h/g, " ")
    .trim();
}

function decodeCueText(payload: Uint8Array, format: SubtitleFormat): string {
  const raw = sanitizeText(decodeUtf8(payload));
  if (!raw) return "";
  if (format === "ass" || format === "ssa") {
    return cleanAssDialoguePayload(raw);
  }
  return raw;
}

interface ParsedMkvSubtitleMeta {
  readonly trackNumber: number;
  readonly codecId: string;
  readonly format: SubtitleFormat;
  readonly textExtractable: boolean;
  readonly language?: string;
  readonly name?: string;
  readonly default?: boolean;
  readonly forced?: boolean;
}

function parseTracksElement(bytes: Uint8Array): ParsedMkvSubtitleMeta[] {
  const tracks: ParsedMkvSubtitleMeta[] = [];
  let offset = 0;
  while (offset < bytes.byteLength) {
    const id = readElementId(bytes, offset);
    if (!id) break;
    const size = readVintSize(bytes, offset + id.length);
    if (!size || size.unknown) break;
    const start = offset + id.length + size.length;
    const end = Math.min(bytes.byteLength, start + size.value);
    if (id.value === ID_TRACK_ENTRY) {
      let trackNumber = 0;
      let trackType = 0;
      let codecId = "";
      let language: string | undefined;
      let languageBcp47: string | undefined;
      let name: string | undefined;
      let flagDefault: boolean | undefined;
      let flagForced: boolean | undefined;
      let pos = start;
      while (pos < end) {
        const cid = readElementId(bytes, pos);
        if (!cid) break;
        const csize = readVintSize(bytes, pos + cid.length);
        if (!csize || csize.unknown) break;
        const cstart = pos + cid.length + csize.length;
        const cend = Math.min(end, cstart + csize.value);
        const len = cend - cstart;
        if (cid.value === ID_TRACK_NUMBER && len <= 4) trackNumber = readUintBE(bytes, cstart, len);
        else if (cid.value === ID_TRACK_TYPE && len <= 2) trackType = readUintBE(bytes, cstart, len);
        else if (cid.value === ID_CODEC_ID) codecId = sanitizeText(decodeUtf8(bytes.subarray(cstart, cend)));
        else if (cid.value === ID_LANGUAGE) language = normalizeLanguage(decodeUtf8(bytes.subarray(cstart, cend)));
        else if (cid.value === ID_LANGUAGE_BCP47) languageBcp47 = normalizeLanguage(decodeUtf8(bytes.subarray(cstart, cend)));
        else if (cid.value === ID_NAME) name = sanitizeText(decodeUtf8(bytes.subarray(cstart, cend))) || undefined;
        else if (cid.value === ID_FLAG_DEFAULT && len <= 2) flagDefault = readUintBE(bytes, cstart, len) !== 0;
        else if (cid.value === ID_FLAG_FORCED && len <= 2) flagForced = readUintBE(bytes, cstart, len) !== 0;
        pos = cend;
      }
      if (trackType === TRACK_TYPE_SUBTITLE && trackNumber > 0 && codecId) {
        const { format, extractable } = classifyMatroskaSubtitleCodec(codecId);
        tracks.push({
          trackNumber,
          codecId,
          format,
          textExtractable: extractable,
          language: languageBcp47 ?? language,
          name,
          default: flagDefault,
          forced: flagForced,
        });
      }
    }
    offset = end;
  }
  return tracks;
}

function parseInfoElement(bytes: Uint8Array): { timestampScaleNs: number; title?: string } {
  let timestampScaleNs = 1_000_000;
  let title: string | undefined;
  let offset = 0;
  while (offset < bytes.byteLength) {
    const id = readElementId(bytes, offset);
    if (!id) break;
    const size = readVintSize(bytes, offset + id.length);
    if (!size || size.unknown) break;
    const start = offset + id.length + size.length;
    const end = Math.min(bytes.byteLength, start + size.value);
    if (id.value === ID_TIMESTAMP_SCALE && end - start <= 8) {
      const value = readUintBE(bytes, start, end - start);
      if (value > 0) timestampScaleNs = value;
    } else if (id.value === ID_TITLE && end - start > 0 && end - start <= 4096) {
      title = sanitizeText(decodeUtf8(bytes.subarray(start, end))) || undefined;
    }
    offset = end;
  }
  return { timestampScaleNs, title };
}

function parseBlockHeader(block: Uint8Array): { trackNumber: number; relTimestamp: number; payloadOffset: number } | null {
  const track = readVintSize(block, 0);
  if (!track || track.length + 3 > block.byteLength) return null;
  const rawTs = (block[track.length]! << 8) | block[track.length + 1]!;
  const relTimestamp = rawTs >= 0x8000 ? rawTs - 0x10000 : rawTs;
  return { trackNumber: track.value, relTimestamp, payloadOffset: track.length + 3 };
}

async function scanMatroskaSubtitleCues(
  source: BinarySource,
  segmentStart: number,
  segmentEnd: number,
  timestampScaleNs: number,
  trackNumber: number,
  format: SubtitleFormat,
  signal: AbortSignal,
): Promise<SubtitleExtractionResult> {
  const reader = new BoundedBinaryReader(source, signal, MAX_SUBTITLE_SCAN_BYTES);
  const cues: SubtitleCue[] = [];
  let textBytes = 0;
  let truncated = false;
  let pos = segmentStart;
  const scaleSec = timestampScaleNs / 1e9;

  try {
    let elements = 0;
    while (pos + 4 < segmentEnd && elements < MAX_TOP_ELEMENTS) {
      signal.throwIfAborted();
      elements += 1;
      const head = await reader.read(pos, Math.min(16, segmentEnd - pos));
      const id = readElementId(head, 0);
      if (!id) break;
      const size = readVintSize(head, id.length);
      if (!size) break;
      const dataStart = pos + id.length + size.length;
      const dataEnd = size.unknown ? segmentEnd : Math.min(segmentEnd, dataStart + size.value);

      if (id.value === ID_CLUSTER) {
        let clusterTs = 0;
        let cpos = dataStart;
        let nextTopLevelPos: number | null = null;
        while (cpos + 3 < dataEnd) {
          signal.throwIfAborted();
          const chead = await reader.read(cpos, Math.min(16, dataEnd - cpos));
          const cid = readElementId(chead, 0);
          if (!cid) break;
          // If unknown-size cluster hits another top-level element, step back and let outer loop handle it.
          if (size.unknown && (cid.value === ID_CLUSTER || cid.value === ID_TRACKS || cid.value === ID_INFO)) {
            nextTopLevelPos = cpos;
            break;
          }
          const csize = readVintSize(chead, cid.length);
          if (!csize || csize.unknown) break;
          const cdataStart = cpos + cid.length + csize.length;
          const cdataEnd = Math.min(dataEnd, cdataStart + csize.value);

          if (cid.value === ID_CLUSTER_TIMESTAMP && csize.value <= 8) {
            const tsBytes = await reader.read(cdataStart, csize.value);
            clusterTs = readUintBE(tsBytes, 0, tsBytes.byteLength);
          } else if (cid.value === ID_SIMPLE_BLOCK && csize.value <= 256 * 1024) {
            // Peek first 8 bytes to check track number before reading full payload
            const peek = await reader.read(cdataStart, Math.min(12, csize.value));
            const hdr = parseBlockHeader(peek);
            if (hdr && hdr.trackNumber === trackNumber) {
              const payloadLen = csize.value - hdr.payloadOffset;
              const payload = payloadLen > 0 ? await reader.read(cdataStart + hdr.payloadOffset, payloadLen) : new Uint8Array(0);
              const text = decodeCueText(payload, format);
              if (text) {
                textBytes += text.length;
                if (cues.length >= MAX_SUBTITLE_CUES || textBytes > MAX_SUBTITLE_TEXT_BYTES) {
                  truncated = true;
                  return { cues, truncated };
                }
                cues.push({
                  index: cues.length + 1,
                  startSeconds: Math.max(0, (clusterTs + hdr.relTimestamp) * scaleSec),
                  endSeconds: null,
                  text,
                });
              }
            }
          } else if (cid.value === ID_BLOCK_GROUP && csize.value <= 256 * 1024) {
            const group = await reader.read(cdataStart, csize.value);
            let gpos = 0;
            let blockBytes: Uint8Array | null = null;
            let blockDuration: number | null = null;
            while (gpos < group.byteLength) {
              const gid = readElementId(group, gpos);
              if (!gid) break;
              const gsize = readVintSize(group, gpos + gid.length);
              if (!gsize || gsize.unknown) break;
              const gstart = gpos + gid.length + gsize.length;
              const gend = Math.min(group.byteLength, gstart + gsize.value);
              if (gid.value === ID_BLOCK) blockBytes = group.subarray(gstart, gend);
              else if (gid.value === ID_BLOCK_DURATION && gend - gstart <= 8) {
                blockDuration = readUintBE(group, gstart, gend - gstart);
              }
              gpos = gend;
            }
            if (blockBytes) {
              const hdr = parseBlockHeader(blockBytes);
              if (hdr && hdr.trackNumber === trackNumber) {
                const text = decodeCueText(blockBytes.subarray(hdr.payloadOffset), format);
                if (text) {
                  textBytes += text.length;
                  if (cues.length >= MAX_SUBTITLE_CUES || textBytes > MAX_SUBTITLE_TEXT_BYTES) {
                    truncated = true;
                    return { cues, truncated };
                  }
                  const startSeconds = Math.max(0, (clusterTs + hdr.relTimestamp) * scaleSec);
                  const endSeconds = blockDuration !== null ? startSeconds + blockDuration * scaleSec : null;
                  cues.push({ index: cues.length + 1, startSeconds, endSeconds, text });
                }
              }
            }
          }
          cpos = cdataEnd;
        }
        if (size.unknown && nextTopLevelPos !== null && nextTopLevelPos > pos) {
          pos = nextTopLevelPos;
          continue;
        }
      }
      if (size.unknown || dataEnd <= pos) break;
      pos = dataEnd;
    }
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      truncated = true;
    } else {
      throw error;
    }
  }

  return { cues, truncated };
}

export interface MatroskaSupplementalInfo {
  readonly subtitles: readonly SubtitleTrackDescriptor[];
  readonly segmentTitle?: string;
}

export async function discoverMatroskaSubtitles(
  source: BinarySource,
  signal: AbortSignal,
): Promise<MatroskaSupplementalInfo> {
  if (source.size < 16) return { subtitles: [] };
  const reader = new BoundedBinaryReader(source, signal, 2 * 1024 * 1024);
  try {
    const head = await reader.read(0, Math.min(64, source.size));
    const ebmlId = readElementId(head, 0);
    if (!ebmlId || ebmlId.value !== ID_EBML) return { subtitles: [] };
    const ebmlSize = readVintSize(head, ebmlId.length);
    if (!ebmlSize || ebmlSize.unknown) return { subtitles: [] };
    const segOffset = ebmlId.length + ebmlSize.length + ebmlSize.value;
    if (segOffset + 8 >= source.size) return { subtitles: [] };

    const segHead = await reader.read(segOffset, Math.min(16, source.size - segOffset));
    const segId = readElementId(segHead, 0);
    if (!segId || segId.value !== ID_SEGMENT) return { subtitles: [] };
    const segSize = readVintSize(segHead, segId.length);
    if (!segSize) return { subtitles: [] };
    const segStart = segOffset + segId.length + segSize.length;
    const segEnd = segSize.unknown ? source.size : Math.min(source.size, segStart + segSize.value);

    let timestampScaleNs = 1_000_000;
    let segmentTitle: string | undefined;
    let subtitleTracks: ParsedMkvSubtitleMeta[] = [];
    let pos = segStart;
    let elements = 0;

    while (pos + 4 < segEnd && elements < 64) {
      elements += 1;
      const elHead = await reader.read(pos, Math.min(16, segEnd - pos));
      const id = readElementId(elHead, 0);
      if (!id) break;
      const size = readVintSize(elHead, id.length);
      if (!size) break;
      const dataStart = pos + id.length + size.length;
      if (id.value === ID_CLUSTER) break;
      if (size.unknown) break;
      const dataEnd = Math.min(segEnd, dataStart + size.value);
      if (id.value === ID_INFO && size.value <= MAX_HEADER_ELEMENT_BYTES) {
        const infoBytes = await reader.read(dataStart, size.value);
        const info = parseInfoElement(infoBytes);
        timestampScaleNs = info.timestampScaleNs;
        segmentTitle = info.title;
      } else if (id.value === ID_TRACKS && size.value <= MAX_HEADER_ELEMENT_BYTES) {
        const tracksBytes = await reader.read(dataStart, size.value);
        subtitleTracks = parseTracksElement(tracksBytes);
      }
      if (dataEnd <= pos) break;
      pos = dataEnd;
    }

    const subtitles = subtitleTracks.map((track, idx): SubtitleTrackDescriptor => ({
      subtitleIndex: idx + 1,
      trackId: track.trackNumber,
      codec: track.codecId,
      subtitleFormat: track.format,
      textExtractable: track.textExtractable,
      language: track.language,
      name: track.name,
      default: track.default,
      forced: track.forced,
      readCues: async (readSignal) => {
        if (!track.textExtractable) {
          return {
            cues: [],
            truncated: false,
            note: `Subtitle track "${track.codecId}" uses a non-text/bitmap format; text extraction is not supported.`,
          };
        }
        return scanMatroskaSubtitleCues(
          source,
          segStart,
          segEnd,
          timestampScaleNs,
          track.trackNumber,
          track.format,
          readSignal,
        );
      },
    }));
    return { subtitles, segmentTitle };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof BudgetExceededError) return { subtitles: [] };
    return { subtitles: [] };
  }
}
