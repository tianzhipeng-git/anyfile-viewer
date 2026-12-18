import { AgentError, type BinarySource } from "@anyfile/viewer-protocol";
import {
  ADTS,
  AttachedFile,
  CustomSource,
  FLAC,
  Input,
  MATROSKA,
  MP3,
  MP4,
  MPEG_TS,
  OGG,
  QTFF,
  WAVE,
  WEBM,
  type InputFormat,
  type MetadataTags,
} from "mediabunny";
import {
  BoundedBinaryReader,
  BudgetExceededError,
  DEFAULT_METADATA_IO_BUDGET_BYTES,
  estimateBitrate,
  extensionOf,
  normalizeLanguage,
  readUint16BE,
  readUint32BE,
  sanitizeText,
} from "./io";
import { discoverMatroskaSubtitles } from "./subtitles-mkv";
import { discoverIsoBmffSubtitles } from "./subtitles-mp4";
import type {
  MediaAttachmentInfo,
  MediaExtraction,
  MediaTagEntry,
  MediaTrackInfo,
  SubtitleTrackDescriptor,
} from "./types";

const MAX_TAGS = 200;
const MAX_TAG_VALUE_CHARS = 2000;

export const MEDIABUNNY_FORMATS = {
  adts: ADTS,
  flac: FLAC,
  matroska: MATROSKA,
  mp3: MP3,
  mp4: MP4,
  mpegTs: MPEG_TS,
  ogg: OGG,
  qtff: QTFF,
  wave: WAVE,
  webm: WEBM,
} as const;

export type MediabunnyFormatKey = keyof typeof MEDIABUNNY_FORMATS;

interface TheoraHeader {
  readonly width: number;
  readonly height: number;
  readonly frameRate?: number;
}

/** Parses Ogg Theora identification header (packet starting with 0x80 "theora"). */
function parseOggTheoraHeader(head: Uint8Array): TheoraHeader | null {
  const sig = [0x80, 0x74, 0x68, 0x65, 0x6f, 0x72, 0x61]; // \x80theora
  for (let i = 0; i + 42 <= head.byteLength; i += 1) {
    let matched = true;
    for (let j = 0; j < sig.length; j += 1) {
      if (head[i + j] !== sig[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    // Theora spec section 6.2:
    // bytes 10..11: FMBW (*16), 12..13: FMBH (*16)
    // bytes 14..16: PICW (24-bit), 17..19: PICH (24-bit)
    // bytes 22..25: FRN (32-bit), 26..29: FRD (32-bit)
    const picW = (head[i + 14]! << 16) | (head[i + 15]! << 8) | head[i + 16]!;
    const picH = (head[i + 17]! << 16) | (head[i + 18]! << 8) | head[i + 19]!;
    const fmbW = readUint16BE(head, i + 10) * 16;
    const fmbH = readUint16BE(head, i + 12) * 16;
    const width = picW > 0 ? picW : fmbW;
    const height = picH > 0 ? picH : fmbH;
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) continue;
    const frn = readUint32BE(head, i + 22);
    const frd = readUint32BE(head, i + 26);
    const frameRate = frn > 0 && frd > 0 ? Math.round((frn / frd) * 1000) / 1000 : undefined;
    return { width, height, frameRate };
  }
  return null;
}

function normalizeContainerName(format: InputFormat, fileName: string): string {
  const ext = extensionOf(fileName);
  if (format === QTFF) return "QuickTime";
  if (format === MPEG_TS) return "MPEG-TS";
  if (format === MP4 && (ext === ".3gp" || ext === ".3g2")) return "3GPP";
  return format.name;
}

function extractTagsAndAttachments(tags: MetadataTags): {
  readonly entries: readonly MediaTagEntry[];
  readonly attachments: readonly MediaAttachmentInfo[];
} {
  const entries: MediaTagEntry[] = [];
  const seenKeys = new Set<string>();
  const pushTag = (key: string, value: string | number | Date | undefined | null) => {
    if (entries.length >= MAX_TAGS || value === undefined || value === null) return;
    const normKey = key.trim();
    if (!normKey) return;
    const text = value instanceof Date
      ? (Number.isFinite(value.getTime()) ? value.toISOString() : "")
      : sanitizeText(String(value));
    if (!text) return;
    const lower = normKey.toLowerCase();
    if (seenKeys.has(lower)) return;
    seenKeys.add(lower);
    entries.push({
      key: normKey,
      value: text.length > MAX_TAG_VALUE_CHARS ? `${text.slice(0, MAX_TAG_VALUE_CHARS)}…` : text,
    });
  };

  pushTag("title", tags.title);
  pushTag("artist", tags.artist);
  pushTag("album", tags.album);
  pushTag("albumArtist", tags.albumArtist);
  pushTag("genre", tags.genre);
  pushTag("date", tags.date);
  if (tags.trackNumber !== undefined) {
    pushTag("track", tags.tracksTotal ? `${tags.trackNumber}/${tags.tracksTotal}` : String(tags.trackNumber));
  }
  if (tags.discNumber !== undefined) {
    pushTag("disc", tags.discsTotal ? `${tags.discNumber}/${tags.discsTotal}` : String(tags.discNumber));
  }
  pushTag("description", tags.description);
  pushTag("comment", tags.comment);
  pushTag("lyrics", tags.lyrics);

  const attachments: MediaAttachmentInfo[] = [];
  if (Array.isArray(tags.images)) {
    for (let i = 0; i < tags.images.length; i += 1) {
      const img = tags.images[i]!;
      attachments.push({
        name: img.name?.trim() || `cover-${i + 1}`,
        mimeType: img.mimeType || undefined,
        sizeBytes: img.data?.byteLength,
        kind: img.kind || "image",
      });
    }
  }

  if (tags.raw && typeof tags.raw === "object") {
    for (const [rawKey, rawVal] of Object.entries(tags.raw)) {
      if (rawVal instanceof AttachedFile) {
        attachments.push({
          name: rawVal.name?.trim() || rawKey,
          mimeType: rawVal.mimeType || undefined,
          sizeBytes: rawVal.data?.byteLength,
          kind: "attachment",
        });
      } else if (typeof rawVal === "string") {
        pushTag(rawKey, rawVal);
      } else if (rawVal && typeof rawVal === "object" && !(rawVal instanceof Uint8Array)) {
        // e.g. ID3v2 TXXX user-defined text frames
        for (const [subKey, subVal] of Object.entries(rawVal)) {
          if (typeof subVal === "string") {
            pushTag(`${rawKey}:${subKey}`, subVal);
          }
        }
      }
    }
  }

  return { entries, attachments };
}

export async function extractWithMediabunny(
  source: BinarySource,
  signal: AbortSignal,
  formatKeys: readonly MediabunnyFormatKey[],
  pluginId: string,
): Promise<MediaExtraction> {
  if (source.size <= 0) {
    throw new AgentError("invalid-file", "Media file is empty.", { pluginId });
  }
  const reader = new BoundedBinaryReader(source, signal, DEFAULT_METADATA_IO_BUDGET_BYTES);
  const customSource = new CustomSource({
    getSize: () => source.size,
    read: (start, end) => reader.read(start, end - start),
  });
  const formats = formatKeys.map((key) => MEDIABUNNY_FORMATS[key]);
  const input = new Input({ source: customSource, formats });
  const onAbort = () => input.dispose();
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    signal.throwIfAborted();
    let readable = false;
    try {
      readable = await input.canRead();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof BudgetExceededError) {
        throw new AgentError("invalid-file", "Media container header could not be parsed within read budget.", { pluginId });
      }
      throw new AgentError("invalid-file", "File is not a valid supported media container.", { pluginId, cause: error });
    }
    if (!readable) {
      throw new AgentError("invalid-file", "File is not a valid supported media container.", { pluginId });
    }

    const format = await input.getFormat();
    const container = normalizeContainerName(format, source.name);
    const mimeType = await input.getMimeType().catch(() => undefined);
    const rawTracks = await input.getTracks().catch(() => []);

    let durationSeconds: number | null = null;
    try {
      const metaDur = await input.getDurationFromMetadata(rawTracks, { skipLiveWait: true });
      if (metaDur !== null && Number.isFinite(metaDur) && metaDur >= 0) {
        durationSeconds = Math.round(metaDur * 1000) / 1000;
      }
    } catch {
      // ignore metadata duration error
    }
    if (durationSeconds === null && source.size <= 16 * 1024 * 1024) {
      try {
        const computed = await input.computeDuration(rawTracks, { skipLiveWait: true });
        if (Number.isFinite(computed) && computed >= 0) {
          durationSeconds = Math.round(computed * 1000) / 1000;
        }
      } catch {
        // ignore compute duration error (e.g. budget exceeded or unsupported codec)
      }
    }

    const tracks: MediaTrackInfo[] = [];
    for (const track of rawTracks) {
      signal.throwIfAborted();
      const codec = (await track.getCodec().catch(() => null)) ?? "unknown";
      const codecDetail = (await track.getCodecParameterString().catch(() => null)) ?? undefined;
      const language = normalizeLanguage(track.languageCode);
      const name = track.name?.trim() || undefined;
      if (track.isVideoTrack()) {
        tracks.push({
          index: tracks.length + 1,
          trackId: track.id,
          kind: "video",
          codec,
          codecDetail,
          language,
          name,
          default: track.disposition?.default || undefined,
          forced: track.disposition?.forced || undefined,
          width: track.codedWidth || undefined,
          height: track.codedHeight || undefined,
          rotation: track.rotation || undefined,
        });
      } else if (track.isAudioTrack()) {
        tracks.push({
          index: tracks.length + 1,
          trackId: track.id,
          kind: "audio",
          codec,
          codecDetail,
          language,
          name,
          default: track.disposition?.default || undefined,
          forced: track.disposition?.forced || undefined,
          channels: track.numberOfChannels || undefined,
          sampleRate: track.sampleRate || undefined,
        });
      }
    }

    // Ogg Theora augmentation (Mediabunny skips Theora video tracks).
    if (format === OGG && !tracks.some((t) => t.kind === "video")) {
      try {
        const head = await source.read(0, Math.min(16 * 1024, source.size), signal);
        const theora = parseOggTheoraHeader(head);
        if (theora) {
          tracks.unshift({
            index: 1,
            kind: "video",
            codec: "theora",
            width: theora.width,
            height: theora.height,
            frameRate: theora.frameRate,
          });
          // Re-index tracks sequentially
          for (let i = 0; i < tracks.length; i += 1) {
            tracks[i] = { ...tracks[i]!, index: i + 1 };
          }
        }
      } catch {
        // ignore Ogg header read failure
      }
    }

    // Discover embedded subtitle tracks for Matroska/WebM and ISO-BMFF (MP4/MOV/3GP)
    let subtitles: readonly SubtitleTrackDescriptor[] = [];
    let segmentTitle: string | undefined;
    if (format === MATROSKA || format === WEBM) {
      const mkvInfo = await discoverMatroskaSubtitles(source, signal);
      subtitles = mkvInfo.subtitles;
      segmentTitle = mkvInfo.segmentTitle;
    } else if (format === MP4 || format === QTFF) {
      subtitles = await discoverIsoBmffSubtitles(source, signal);
    }

    for (const sub of subtitles) {
      tracks.push({
        index: tracks.length + 1,
        trackId: sub.trackId,
        kind: "subtitle",
        codec: sub.codec,
        language: sub.language,
        name: sub.name,
        default: sub.default,
        forced: sub.forced,
        subtitleFormat: sub.subtitleFormat,
        textExtractable: sub.textExtractable,
      });
    }

    if (tracks.length === 0) {
      throw new AgentError("invalid-file", "Media file contains no recognizable tracks.", { pluginId });
    }

    const rawTags = await input.getMetadataTags().catch((): MetadataTags => ({}));
    const mergedTags: MetadataTags = segmentTitle && !rawTags.title ? { ...rawTags, title: segmentTitle } : rawTags;
    const { entries: tags, attachments } = extractTagsAndAttachments(mergedTags);

    return {
      container,
      mimeType,
      durationSeconds,
      bitrateBps: estimateBitrate(source.size, durationSeconds),
      tracks,
      tags,
      attachments,
      subtitles,
    };
  } finally {
    signal.removeEventListener("abort", onAbort);
    input.dispose();
  }
}
