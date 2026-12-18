import {
  AgentError,
  abortError,
  isViewerAbortError,
  paginateLines,
  type ExtractContext,
  type ExtractedEntryFile,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

import { IsoParseError, type IsoEntry, type IsoImage } from "./iso9660";
import { loadIso, sourceReader } from "./load";

const PLUGIN_ID = "iso-image";
const ENTRY_PREFIX = "entry:";
const MAX_ENTRY_TARGETS = 50;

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

function entryTargets(entries: readonly IsoEntry[]): { targets: TargetEntry[]; truncated: boolean } {
  const targets: TargetEntry[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for (const entry of entries) {
    if (entry.type !== "file" || seen.has(entry.path)) continue;
    seen.add(entry.path);
    if (targets.length >= MAX_ENTRY_TARGETS) {
      truncated = true;
      break;
    }
    targets.push({ id: `${ENTRY_PREFIX}${entry.path}`, title: entry.path, kind: "entry", size: entry.size });
  }
  return { targets, truncated };
}

const isoExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    const image = await load(context);
    const { volume, entries } = image;
    const fileCount = entries.filter((entry) => entry.type === "file").length;
    const dirCount = entries.filter((entry) => entry.type === "directory").length;
    const entryList = entryTargets(entries);
    const targets: TargetEntry[] = [
      { id: "tree", title: "Directory contents", kind: "tree", size: entries.length },
      ...entryList.targets,
    ];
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
      targets,
      ...(entryList.truncated ? { targetsTruncated: true } : {}),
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

  async openEntry(
    context: ExtractContext,
    params: { readonly entry: string; readonly maxBytes: number },
  ): Promise<ExtractedEntryFile> {
    const image = await load(context);
    const path = params.entry.startsWith(ENTRY_PREFIX) ? params.entry.slice(ENTRY_PREFIX.length) : params.entry;
    const records = image.entries.filter((entry) => entry.path === path && entry.type === "file");
    if (records.length === 0) {
      throw new AgentError("target-not-found", `ISO file not found: "${path}".`, { pluginId: PLUGIN_ID });
    }
    const totalSize = records.reduce((sum, record) => sum + record.size, 0);
    if (totalSize > params.maxBytes) {
      throw new AgentError(
        "resource-limit",
        `ISO file "${path}" exceeds the ${params.maxBytes} byte extraction limit.`,
        { pluginId: PLUGIN_ID },
      );
    }
    const reader = sourceReader(context.source, context.signal);
    const bytes = new Uint8Array(totalSize);
    let offset = 0;
    for (const record of records) {
      const chunk = await reader(record.extentLba * image.volume.blockSize, record.size);
      bytes.set(chunk.subarray(0, Math.min(chunk.length, totalSize - offset)), offset);
      offset += Math.min(chunk.length, totalSize - offset);
      if (offset < totalSize && chunk.length < record.size) break;
    }
    const name = path.split("/").filter(Boolean).pop() ?? path;
    return { name, bytes: bytes.subarray(0, offset) };
  },
};

export default isoExtractor;
