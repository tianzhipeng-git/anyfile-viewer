import {
  AgentError,
  abortError,
  isViewerAbortError,
  paginateLines,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import { IsoParseError, type IsoEntry, type IsoImage } from "./iso9660";
import { loadIso, sourceReader } from "./load";

const PLUGIN_ID = "iso-image";

async function load(context: ExtractContext): Promise<IsoImage> {
  if (context.signal.aborted) throw abortError();
  try {
    return await loadIso(sourceReader(context.source, context.signal), context.source.size, context.signal);
  } catch (error) {
    if (isViewerAbortError(error)) throw error;
    if (error instanceof IsoParseError) {
      throw new AgentError("invalid-file", "The file is damaged or is not a readable ISO 9660 disc image.", {
        pluginId: PLUGIN_ID,
        cause: error,
      });
    }
    throw error;
  }
}

function isoDate(date: Date | undefined): string | undefined {
  return date?.toISOString();
}

function treeLines(image: IsoImage): string[] {
  if (image.entries.length === 0) return ["_The image contains no files._"];
  const sorted = [...image.entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" });
  });
  return sorted.map((entry: IsoEntry) => {
    const detail = entry.type === "directory" ? "directory" : `${entry.size} B`;
    const modified = isoDate(entry.modified);
    return `- \`${entry.path}\` — ${detail}${modified ? ` · ${modified}` : ""}`;
  });
}

const isoExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const image = await load(context);
    const { volume, entries } = image;
    const fileCount = entries.filter((entry) => entry.type === "file").length;
    const dirCount = entries.filter((entry) => entry.type === "directory").length;
    return {
      metadata: {
        ...(volume.volumeLabel ? { volumeLabel: volume.volumeLabel } : {}),
        ...(volume.systemIdentifier ? { systemIdentifier: volume.systemIdentifier } : {}),
        ...(volume.applicationIdentifier ? { applicationIdentifier: volume.applicationIdentifier } : {}),
        joliet: volume.joliet,
        blockSize: volume.blockSize,
        blockCount: volume.blockCount,
        capacityBytes: volume.totalBytes,
        sizeBytes: volume.sizeBytes,
        fileCount,
        directoryCount: dirCount,
        ...(volume.creationDate ? { creationDate: isoDate(volume.creationDate) } : {}),
      },
      targets: [
        { id: "tree", title: "Directory contents", kind: "tree", size: entries.length },
      ],
    };
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    const image = await load(context);
    const target = params.target ?? "tree";
    if (target !== "tree") {
      throw new AgentError("target-not-found", `Target not found: "${target}".`, { pluginId: PLUGIN_ID });
    }
    let lines = treeLines(image);
    const needle = params.filter?.trim().toLowerCase();
    if (needle) lines = lines.filter((line) => line.toLowerCase().includes(needle));
    const page = paginateLines(lines, params.cursor, params.maxBytes, PLUGIN_ID);
    return {
      content: page.content,
      contentType: "markdown",
      truncated: page.truncated,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      ...(needle ? { filterApplied: true } : {}),
    };
  },
};

export default isoExtractor;
