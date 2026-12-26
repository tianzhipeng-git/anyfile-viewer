import {
  AgentError,
  abortError,
  isViewerAbortError,
  paginateLines,
  readBlob,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import {
  formatSubtitleTime,
  MAX_SUBTITLE_BYTES,
  parseSubtitleBytes,
  type SubtitleDocument,
} from "@anyfile/viewer-rendering/subtitles";

const PLUGIN_ID = "subtitle-viewer";

async function loadDocument(context: ExtractContext): Promise<SubtitleDocument> {
  if (context.signal.aborted) throw abortError();
  if (context.file.size > MAX_SUBTITLE_BYTES) {
    throw new AgentError("resource-limit", "The subtitle file exceeds the 32 MiB limit.", { pluginId: PLUGIN_ID });
  }
  try {
    const bytes = await readBlob(context.file, context.signal);
    if (context.signal.aborted) throw abortError();
    return parseSubtitleBytes(bytes, context.file.name);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    throw new AgentError("invalid-file", "The file is damaged or is not a supported text subtitle format.", {
      pluginId: PLUGIN_ID,
      cause: error,
    });
  }
}

function formatSummaryLines(doc: SubtitleDocument, sizeBytes: number): string[] {
  const speakers = new Set(doc.cues.map((c) => c.speaker).filter(Boolean));
  const lines = [
    `# ${doc.title || doc.formatLabel}`,
    `- **Format**: ${doc.formatLabel}`,
    `- **Cues**: ${doc.cues.length}${doc.truncated ? " (truncated)" : ""}`,
    `- **Duration**: ${formatSubtitleTime(doc.durationSeconds)}`,
    `- **File size**: ${sizeBytes} bytes`,
  ];
  if (speakers.size > 0) lines.push(`- **Speakers**: ${speakers.size}`);
  for (const [k, v] of doc.metadata) {
    lines.push(`- **${k}**: ${v}`);
  }
  return lines;
}

const subtitleExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const doc = await loadDocument(context);
    const speakers = Array.from(new Set(doc.cues.map((c) => c.speaker).filter((s): s is string => Boolean(s))));
    const targets: TargetEntry[] = [
      { id: "cues", title: "Timed cues", kind: "list", size: doc.cues.length },
      { id: "transcript", title: "Plain transcript", kind: "text", size: doc.cues.length },
      { id: "summary", title: "Subtitle metadata", kind: "metadata" },
    ];
    return {
      metadata: {
        format: doc.format,
        formatLabel: doc.formatLabel,
        title: doc.title ?? null,
        cueCount: doc.cues.length,
        durationSeconds: Math.round(doc.durationSeconds * 1000) / 1000,
        truncated: doc.truncated,
        speakers: speakers.slice(0, 50),
        sizeBytes: context.source.size,
      },
      targets,
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const doc = await loadDocument(context);
    const target = params.target ?? "cues";
    const needle = params.filter?.trim().toLowerCase();

    if (target === "summary") {
      let lines = formatSummaryLines(doc, context.source.size);
      if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
      const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      return {
        content: page.content,
        contentType: "markdown",
        truncated: page.truncated,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        ...(needle ? { filterApplied: true } : {}),
      };
    }

    if (target === "cues") {
      let cues = doc.cues;
      if (needle) {
        cues = cues.filter((cue) =>
          cue.text.toLowerCase().includes(needle)
          || (cue.speaker?.toLowerCase().includes(needle) ?? false));
      }
      const lines = cues.map((cue) => {
        const speaker = cue.speaker ? ` **${cue.speaker}**:` : "";
        return `${cue.index}. [${formatSubtitleTime(cue.startSeconds)} → ${formatSubtitleTime(cue.endSeconds)}]${speaker} ${cue.text.replace(/\n/g, " / ")}`;
      });
      const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      return {
        content: page.content,
        contentType: "markdown",
        truncated: page.truncated,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        ...(needle ? { filterApplied: true } : {}),
      };
    }

    if (target === "transcript") {
      let cues = doc.cues;
      if (needle) {
        cues = cues.filter((cue) =>
          cue.text.toLowerCase().includes(needle)
          || (cue.speaker?.toLowerCase().includes(needle) ?? false));
      }
      const lines = cues.map((cue) =>
        `${cue.speaker ? `${cue.speaker}: ` : ""}${cue.text.replace(/\n/g, " ")}`,
      );
      const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
      return {
        content: page.content,
        contentType: "text",
        truncated: page.truncated,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        ...(needle ? { filterApplied: true } : {}),
      };
    }

    throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId: PLUGIN_ID });
  },
};

export default subtitleExtractor;
