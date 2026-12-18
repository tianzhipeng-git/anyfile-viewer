import {
  AgentError,
  HARD_READ_MAX_BYTES,
  markdownDocumentHeader,
  paginateLines,
  paginateText,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type InspectPayload,
  type JsonValue,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { formatBitrate, formatDuration, formatSrtTimestamp } from "./io";
import type { MediaExtraction, MediaTrackInfo, SubtitleTrackDescriptor } from "./types";

export interface CreateMediaExtractorOptions {
  readonly pluginId: string;
  readonly extract: (context: ExtractContext) => Promise<MediaExtraction>;
}

function formatTrackSpecs(track: MediaTrackInfo): string {
  const parts: string[] = [];
  if (track.kind === "video") {
    if (track.width && track.height) parts.push(`${track.width}×${track.height}`);
    if (track.frameRate) parts.push(`${track.frameRate} fps`);
    if (track.rotation) parts.push(`rot ${track.rotation}°`);
  } else if (track.kind === "audio") {
    if (track.channels) parts.push(`${track.channels} ch`);
    if (track.sampleRate) parts.push(`${track.sampleRate} Hz`);
    if (track.bitDepth) parts.push(`${track.bitDepth}-bit`);
  } else if (track.kind === "subtitle") {
    if (track.subtitleFormat) parts.push(track.subtitleFormat);
    parts.push(track.textExtractable ? "text" : "non-text");
  }
  if (track.bitrateBps) parts.push(formatBitrate(track.bitrateBps));
  if (track.codecDetail && track.codecDetail !== track.codec) parts.push(track.codecDetail);
  return parts.join(", ") || "—";
}

function formatTrackFlags(track: MediaTrackInfo): string {
  const flags: string[] = [];
  if (track.default) flags.push("default");
  if (track.forced) flags.push("forced");
  return flags.join(", ") || "—";
}

function subtitleTargetTitle(sub: SubtitleTrackDescriptor): string {
  const parts: string[] = [];
  if (sub.language) parts.push(sub.language);
  parts.push(sub.codec);
  if (sub.name) parts.push(sub.name);
  return `Subtitle ${sub.subtitleIndex} (${parts.join(" · ")})`;
}

function buildMetadata(data: MediaExtraction, fileSizeBytes: number): Record<string, JsonValue> {
  const videoTracks = data.tracks.filter((t) => t.kind === "video");
  const audioTracks = data.tracks.filter((t) => t.kind === "audio");
  const subtitleTracks = data.tracks.filter((t) => t.kind === "subtitle");
  const primaryVideo = videoTracks[0];
  const primaryAudio = audioTracks[0];

  const meta: Record<string, JsonValue> = {
    container: data.container,
    fileSizeBytes,
    durationSeconds: data.durationSeconds,
    bitrateBps: data.bitrateBps,
    trackCount: data.tracks.length,
    videoTrackCount: videoTracks.length,
    audioTrackCount: audioTracks.length,
    subtitleTrackCount: subtitleTracks.length,
    textSubtitleTrackCount: data.subtitles.filter((s) => s.textExtractable).length,
    videoCodecs: [...new Set(videoTracks.map((t) => t.codec))],
    audioCodecs: [...new Set(audioTracks.map((t) => t.codec))],
    subtitleCodecs: [...new Set(subtitleTracks.map((t) => t.codec))],
    tagCount: data.tags.length,
    attachmentCount: data.attachments.length,
  };
  if (data.mimeType) meta.mimeType = data.mimeType;
  if (primaryVideo?.width) meta.width = primaryVideo.width;
  if (primaryVideo?.height) meta.height = primaryVideo.height;
  if (primaryVideo?.frameRate) meta.frameRate = primaryVideo.frameRate;
  if (primaryAudio?.channels) meta.channels = primaryAudio.channels;
  if (primaryAudio?.sampleRate) meta.sampleRate = primaryAudio.sampleRate;

  for (const key of ["title", "artist", "album"] as const) {
    const found = data.tags.find((t) => t.key.toLowerCase() === key);
    if (found) meta[key] = found.value;
  }
  return meta;
}

function buildTargets(data: MediaExtraction): TargetEntry[] {
  const targets: TargetEntry[] = [
    { id: "summary", title: "Media summary", kind: "summary" },
    { id: "tracks", title: `Tracks (${data.tracks.length})`, kind: "table" },
  ];
  if (data.tags.length > 0 || data.attachments.length > 0) {
    targets.push({
      id: "tags",
      title: `Metadata tags (${data.tags.length + data.attachments.length})`,
      kind: "table",
    });
  }
  for (const sub of data.subtitles) {
    targets.push({
      id: `subtitle:${sub.subtitleIndex}`,
      title: subtitleTargetTitle(sub),
      kind: "subtitle",
    });
  }
  return targets;
}

function renderSummaryMarkdown(data: MediaExtraction, fileName: string, fileSizeBytes: number): string {
  const videoTracks = data.tracks.filter((t) => t.kind === "video");
  const audioTracks = data.tracks.filter((t) => t.kind === "audio");
  const subtitleTracks = data.tracks.filter((t) => t.kind === "subtitle");

  const fields: Record<string, string> = {
    Container: data.container,
    ...(data.mimeType ? { "MIME type": data.mimeType } : {}),
    "File size": `${fileSizeBytes.toLocaleString("en-US")} bytes`,
    Duration: data.durationSeconds !== null ? `${formatDuration(data.durationSeconds)} (${data.durationSeconds}s)` : "unknown",
    Bitrate: formatBitrate(data.bitrateBps),
    Tracks: `${videoTracks.length} video, ${audioTracks.length} audio, ${subtitleTracks.length} subtitle`,
  };

  if (videoTracks.length > 0) {
    fields.Video = videoTracks.map((t) => `${t.codec} (${formatTrackSpecs(t)})`).join("; ");
  }
  if (audioTracks.length > 0) {
    fields.Audio = audioTracks
      .map((t) => `${t.codec}${t.language ? ` [${t.language}]` : ""} (${formatTrackSpecs(t)})`)
      .join("; ");
  }
  if (subtitleTracks.length > 0) {
    fields.Subtitles = subtitleTracks
      .map((t) => `${t.codec}${t.language ? ` [${t.language}]` : ""}${t.textExtractable ? "" : " (non-text)"}`)
      .join("; ");
  }

  for (const key of ["title", "artist", "album", "date", "genre"] as const) {
    const found = data.tags.find((t) => t.key.toLowerCase() === key);
    if (found) {
      fields[key[0]!.toUpperCase() + key.slice(1)] = found.value;
    }
  }
  if (data.attachments.length > 0) {
    fields.Attachments = data.attachments
      .map((a) => `${a.name}${a.mimeType ? ` (${a.mimeType})` : ""}`)
      .join(", ");
  }

  return markdownDocumentHeader(fileName || data.container, fields);
}

function readFilteredMarkdown(text: string, params: ReadParams, pluginId: string): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) {
    return paginateText(text, params.cursor, maxBytes, "markdown", pluginId);
  }
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return {
    contentType: "markdown",
    ...paginateLines(lines, params.cursor, maxBytes, pluginId),
    filterApplied: true,
  };
}

function readTableTarget(
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  params: ReadParams,
  pluginId: string,
): ReadResult {
  const start = parsePositionCursor(params.cursor, "row:", pluginId);
  if (start > rows.length) {
    throw new AgentError("target-not-found", `Cursor row ${start} is out of range.`, { pluginId });
  }
  const needle = params.filter?.trim().toLowerCase();
  const sliced = rows.slice(start).map((row) => {
    if (!needle) return row;
    return row.some((cell) => cell.toLowerCase().includes(needle)) ? row : null;
  });
  const result = renderMarkdownTablePage({
    columns,
    rows: sliced,
    start,
    maxBytes: params.maxBytes,
    cursorPrefix: "row:",
  });
  return needle ? { ...result, filterApplied: true } : result;
}

async function readSubtitleTarget(
  sub: SubtitleTrackDescriptor,
  params: ReadParams,
  signal: AbortSignal,
  pluginId: string,
): Promise<ReadResult> {
  const extracted = await sub.readCues(signal);
  const headerFields: Record<string, string> = {
    Codec: sub.codec,
    Format: sub.subtitleFormat,
    ...(sub.language ? { Language: sub.language } : {}),
    ...(sub.name ? { Name: sub.name } : {}),
    Cues: `${extracted.cues.length}${extracted.truncated ? " (truncated)" : ""}`,
  };
  const header = markdownDocumentHeader(`Subtitle ${sub.subtitleIndex}`, headerFields);

  let body: string;
  if (extracted.note) {
    body = `${header}\n\n${extracted.note}`;
  } else if (extracted.cues.length === 0) {
    body = `${header}\n\n(No subtitle cues found in this track.)`;
  } else {
    const cueLines = extracted.cues.map((cue) => {
      const start = formatSrtTimestamp(cue.startSeconds);
      const timeRange = cue.endSeconds !== null ? `${start} --> ${formatSrtTimestamp(cue.endSeconds)}` : start;
      return `[${timeRange}] ${cue.text.replace(/\r?\n/g, " / ")}`;
    });
    body = `${header}\n\n${cueLines.join("\n")}`;
  }
  return readFilteredMarkdown(body, params, pluginId);
}

export function createMediaExtractor(options: CreateMediaExtractorOptions): StructuredExtractor {
  const { pluginId, extract } = options;

  return {
    async inspect(context: ExtractContext): Promise<InspectPayload> {
      context.signal.throwIfAborted();
      const data = await extract(context);
      return {
        metadata: buildMetadata(data, context.source.size),
        targets: buildTargets(data),
      };
    },

    async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
      context.signal.throwIfAborted();
      const data = await extract(context);
      const target = params.target ?? "summary";

      if (target === "summary") {
        const text = renderSummaryMarkdown(data, context.source.name, context.source.size);
        return readFilteredMarkdown(text, params, pluginId);
      }

      if (target === "tracks") {
        const rows = data.tracks.map((t) => [
          String(t.index),
          t.kind,
          t.codec,
          t.language ?? "—",
          formatTrackSpecs(t),
          formatTrackFlags(t),
          t.name ?? "—",
        ]);
        return readTableTarget(["#", "Type", "Codec", "Language", "Specs", "Flags", "Name"], rows, params, pluginId);
      }

      if (target === "tags") {
        if (data.tags.length === 0 && data.attachments.length === 0) {
          throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId });
        }
        const rows: [string, string, string][] = [
          ...data.tags.map((t): [string, string, string] => ["tag", t.key, t.value]),
          ...data.attachments.map((a): [string, string, string] => [
            a.kind ?? "attachment",
            a.name,
            [a.mimeType, a.sizeBytes !== undefined ? `${a.sizeBytes} bytes` : undefined].filter(Boolean).join(", ") || "—",
          ]),
        ];
        return readTableTarget(["Kind", "Key", "Value"], rows, params, pluginId);
      }

      if (target.startsWith("subtitle:")) {
        const match = /^subtitle:([1-9]\d*)$/.exec(target);
        const index = match ? Number(match[1]) : 0;
        const sub = data.subtitles.find((s) => s.subtitleIndex === index);
        if (!sub) {
          throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId });
        }
        return readSubtitleTarget(sub, params, context.signal, pluginId);
      }

      throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId });
    },
  };
}
