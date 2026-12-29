import { parseXmlDocument } from "@anyfile/runtime-assets/xml";
import {
  AgentError,
  abortError,
  createSessionExtractor,
  isViewerAbortError,
  paginateText,
  parsePositionCursor,
  renderMarkdownTablePage,
  type ExtractContext,
  type ExtractedEntryFile,
  type ExtractorSession,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { PstArchive, type FolderInfo, type MessageDetail } from "./messaging";
import { decompressRtf, rtfToBody } from "./rtf";
import { PstError } from "./types";

const PLUGIN_ID = "outlook-pst";
const FOLDER_PAGE_ROWS = 100;
const MAX_FOLDERS = 256;
const MAX_FOLDER_DEPTH = 6;
const MAX_EMBEDDED_DEPTH = 4;
const SKIP_HTML_TAGS = new Set(["head", "style", "script", "noscript", "template"]);
const BLOCK_HTML_TAGS = new Set([
  "p", "div", "section", "article", "header", "footer", "blockquote", "pre",
  "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "hr", "table", "ul", "ol",
]);

interface IndexedFolder {
  readonly folder: FolderInfo;
  readonly path: string;
}

function mapPstError(error: unknown): never {
  if (error instanceof AgentError) throw error;
  if (isViewerAbortError(error)) throw error;
  if (error instanceof PstError) {
    const code =
      error.code === "resource-limit"
        ? "resource-limit"
        : error.code === "unsupported"
          ? "encrypted-file"
          : "invalid-file";
    throw new AgentError(code, error.message, { pluginId: PLUGIN_ID, cause: error });
  }
  throw new AgentError(
    "invalid-file",
    error instanceof Error ? error.message : "Failed to parse PST archive.",
    { pluginId: PLUGIN_ID, cause: error },
  );
}

async function collectFolders(
  archive: PstArchive,
  signal: AbortSignal,
): Promise<{ readonly folders: IndexedFolder[]; readonly truncated: boolean }> {
  const out: IndexedFolder[] = [];
  let truncated = false;
  const top = await archive.subfolders(archive.rootFolder.nid);
  const queue: { folder: FolderInfo; path: string; depth: number }[] = top.map((folder) => ({
    folder,
    path: folder.name || `Folder 0x${folder.nid.toString(16)}`,
    depth: 0,
  }));

  while (queue.length > 0) {
    if (out.length >= MAX_FOLDERS) {
      truncated = true;
      break;
    }
    if (signal.aborted) throw abortError();
    const item = queue.shift()!;
    out.push({ folder: item.folder, path: item.path });
    if (item.folder.hasSubfolders) {
      if (item.depth < MAX_FOLDER_DEPTH) {
        const children = await archive.subfolders(item.folder.nid);
        for (const child of children) {
          queue.push({
            folder: child,
            path: `${item.path}/${child.name || `0x${child.nid.toString(16)}`}`,
            depth: item.depth + 1,
          });
        }
      } else {
        truncated = true;
      }
    }
  }
  return { folders: out, truncated };
}

function extractHtmlText(html: string): string {
  const doc = parseXmlDocument(html, "text/html");
  const root = doc.body ?? doc.documentElement;
  if (!root) return "";
  const chunks: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      chunks.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).localName.toLowerCase();
    if (SKIP_HTML_TAGS.has(tag)) return;
    if (tag === "br") {
      chunks.push("\n");
      return;
    }
    const isBlock = BLOCK_HTML_TAGS.has(tag);
    if (isBlock) chunks.push("\n");
    for (const child of Array.from(node.childNodes)) walk(child);
    if (isBlock) chunks.push("\n");
  };
  walk(root);
  return chunks
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractBodyText(detail: MessageDetail): string {
  const plain = detail.text.trim();
  if (plain) return plain;
  if (detail.html) {
    const fromHtml = extractHtmlText(detail.html);
    if (fromHtml) return fromHtml;
  }
  if (detail.rtf) {
    try {
      const rtfBody = rtfToBody(decompressRtf(detail.rtf));
      if (rtfBody.kind === "html") return extractHtmlText(rtfBody.content);
      return rtfBody.content.trim();
    } catch {
      // Ignore corrupt RTF and fall through to empty body.
    }
  }
  return "";
}

function formatMessageMarkdown(detail: MessageDetail, entryPrefix: string): string {
  const parts: string[] = [
    `# ${detail.subject || "(no subject)"}`,
    "",
    `- **From**: ${detail.from}${detail.fromAddress ? ` <${detail.fromAddress}>` : ""}`,
    ...(detail.displayTo ? [`- **To**: ${detail.displayTo}`] : []),
    ...(detail.displayCc ? [`- **Cc**: ${detail.displayCc}`] : []),
    ...(detail.date ? [`- **Date**: ${detail.date.toISOString()}`] : []),
    ...(detail.messageClass ? [`- **Class**: ${detail.messageClass}`] : []),
  ];

  if (detail.attachments.length > 0) {
    parts.push("", "## Attachments");
    for (const att of detail.attachments) {
      const sizeStr = att.size !== null ? `<binary ${att.size} bytes>` : "<binary>";
      const entryId = `${entryPrefix}:${att.nid.toString(16)}`;
      if (att.embeddedMessage) {
        parts.push(`- \`${entryId}\` — ${att.name || "(unnamed)"} (embedded message, ${sizeStr})`);
      } else {
        parts.push(`- \`${entryId}\` — ${att.name || "(unnamed)"} (${att.mime || "application/octet-stream"}, ${sizeStr})`);
      }
    }
  }

  const bodyText = extractBodyText(detail);
  parts.push("", "## Body", "", bodyText || "(empty body)");
  return parts.join("\n");
}

function embeddedMessageFileName(attachmentName: string, subject: string, nid: number): string {
  const raw = (attachmentName || subject || `message-${nid.toString(16)}`).replace(/[\\/\0]/g, "_").trim() || "embedded-message";
  return /\.(?:md|markdown)$/i.test(raw) ? raw : `${raw}.md`;
}

async function openPstSession(context: ExtractContext): Promise<ExtractorSession> {
  if (context.signal.aborted) throw abortError();
  let archive: PstArchive;
  try {
    archive = await PstArchive.open(context.file, context.signal);
  } catch (error) {
    mapPstError(error);
  }
  const fileSize = context.source.size;
  let collectedFolders: { readonly folders: IndexedFolder[]; readonly truncated: boolean } | undefined;

  return {
    async inspect(signal: AbortSignal): Promise<InspectPayload> {
      if (signal.aborted) throw abortError();
      try {
        collectedFolders ??= await collectFolders(archive, signal);
      } catch (error) {
        mapPstError(error);
      }

      const targets: TargetEntry[] = collectedFolders.folders.map(({ folder, path }) => ({
        id: `folder:${folder.nid.toString(16)}`,
        title: path,
        kind: "folder",
        size: folder.contentCount,
      }));

      return {
        metadata: {
          storeName: archive.storeName,
          format: archive.ndb.header.format,
          passwordProtected: archive.passwordProtected,
          sizeBytes: fileSize,
          folderCount: collectedFolders.folders.length,
        },
        targets,
        ...(collectedFolders.truncated ? { targetsTruncated: true } : {}),
      };
    },

    async read(params: ReadParams, signal: AbortSignal): Promise<ReadResult> {
      if (signal.aborted) throw abortError();
      try {
        let target = params.target;
        if (!target) {
          const top = await archive.subfolders(archive.rootFolder.nid);
          const defaultPath = await archive.defaultFolderPath(top);
          const defaultNid = defaultPath[defaultPath.length - 1] ?? top[0]?.nid;
          if (defaultNid === undefined) {
            return {
              content: "(empty PST archive)",
              contentType: "markdown",
              truncated: false,
              ...(params.filter?.trim() ? { filterApplied: false } : {}),
            };
          }
          target = `folder:${defaultNid.toString(16)}`;
        }

        if (target.startsWith("folder:")) {
          const nidHex = target.slice(7);
          if (!/^[0-9a-f]+$/i.test(nidHex)) {
            throw new AgentError("target-not-found", `Invalid PST folder target: "${target}".`, { pluginId: PLUGIN_ID });
          }
          const nid = Number.parseInt(nidHex, 16);
          const folderNode = await archive.ndb.node(nid);
          if (!folderNode) {
            throw new AgentError("target-not-found", `PST folder not found: "${target}".`, { pluginId: PLUGIN_ID });
          }

          const list = await archive.contents(nid);
          const start = parsePositionCursor(params.cursor, "offset:", PLUGIN_ID);
          const batch = await list.page(start, FOLDER_PAGE_ROWS);
          const needle = params.filter?.trim().toLowerCase();
          const rows = batch.map((m) =>
            !needle || [m.subject, m.from, m.to].some((field) => field.toLowerCase().includes(needle))
              ? [`message:${m.nid.toString(16)}`, m.date ? m.date.toISOString() : "", m.from, m.subject || "(no subject)", m.hasAttachments ? "yes" : "no"]
              : null,
          );
          const result = renderMarkdownTablePage({
            columns: ["Target", "Date", "From", "Subject", "Attachments"],
            rows,
            start,
            maxBytes: params.maxBytes,
            cursorPrefix: "offset:",
            hasMoreAfter: () => start + batch.length < list.count,
          });
          return needle ? { ...result, filterApplied: true } : result;
        }

        if (target.startsWith("message:")) {
          const nidHex = target.slice(8);
          if (!/^[0-9a-f]+$/i.test(nidHex)) {
            throw new AgentError("target-not-found", `Invalid PST message target: "${target}".`, { pluginId: PLUGIN_ID });
          }
          const nid = Number.parseInt(nidHex, 16);
          let detail;
          try {
            detail = await archive.message(nid);
          } catch (error) {
            if (error instanceof PstError && error.code === "invalid-file") {
              throw new AgentError("target-not-found", `PST message not found: "${target}".`, { pluginId: PLUGIN_ID });
            }
            throw error;
          }

          const markdown = formatMessageMarkdown(detail, `attachment:${detail.nid.toString(16)}`);
          const result = paginateText(markdown, params.cursor, params.maxBytes, "markdown", PLUGIN_ID);
          return params.filter?.trim() ? { ...result, filterApplied: false } : result;
        }

        throw new AgentError("target-not-found", `Unknown PST target: "${target}".`, { pluginId: PLUGIN_ID });
      } catch (error) {
        mapPstError(error);
      }
    },

    async openEntry(
      params: { readonly entry: string; readonly maxBytes: number },
      signal: AbortSignal,
    ): Promise<ExtractedEntryFile> {
      if (signal.aborted) throw abortError();
      const match = /^attachment:([0-9a-f]+(?::[0-9a-f]+)+)$/i.exec(params.entry);
      if (!match) {
        throw new AgentError("target-not-found", `Invalid PST attachment entry: "${params.entry}".`, { pluginId: PLUGIN_ID });
      }
      const nids = match[1].split(":").map((hex) => Number.parseInt(hex, 16));
      const [messageNid, ...attachmentNids] = nids;
      if (attachmentNids.length > MAX_EMBEDDED_DEPTH) {
        throw new AgentError(
          "resource-limit",
          `Embedded PST attachment depth (${attachmentNids.length}) exceeds the maximum supported depth (${MAX_EMBEDDED_DEPTH}).`,
          { pluginId: PLUGIN_ID },
        );
      }
      try {
        let entry;
        try {
          entry = await archive.attachmentEntry(messageNid, attachmentNids, params.maxBytes);
        } catch (error) {
          if (error instanceof PstError && error.code === "unsupported") {
            throw new AgentError("unsupported-capability", error.message, { pluginId: PLUGIN_ID, cause: error });
          }
          throw error;
        }
        if (!entry) {
          throw new AgentError("target-not-found", `PST attachment not found: "${params.entry}".`, { pluginId: PLUGIN_ID });
        }
        if (entry.kind === "embedded-message") {
          const markdown = formatMessageMarkdown(entry.detail, params.entry);
          const bytes = new TextEncoder().encode(markdown);
          if (bytes.byteLength > params.maxBytes) {
            throw new AgentError(
              "resource-limit",
              `Embedded PST message exceeds the ${params.maxBytes} byte extraction limit.`,
              { pluginId: PLUGIN_ID },
            );
          }
          return {
            name: embeddedMessageFileName(entry.attachment.name, entry.detail.subject, entry.attachment.nid),
            bytes,
            mimeType: "text/markdown",
          };
        }
        return {
          name: entry.attachment.name || "attachment",
          bytes: entry.bytes,
          ...(entry.attachment.mime ? { mimeType: entry.attachment.mime } : {}),
        };
      } catch (error) {
        mapPstError(error);
      }
    },

    dispose() {},
  };
}

const pstExtractor: StructuredExtractor = createSessionExtractor(openPstSession, { openEntry: true });

export default pstExtractor;
