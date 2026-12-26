import { openBookZip, ProtectedBookError, type BookZip } from "@anyfile/archive-metadata-viewer/zip-source";
import { parseXmlDocument } from "@anyfile/runtime-assets/xml";
import {
  AgentError,
  ViewerError,
  abortError,
  isViewerAbortError,
  readBlob,
  type ExtractedEntryFile,
  type TargetEntry,
} from "@anyfile/viewer-protocol";

export const ODF_LIMITS = {
  maxInputBytes: 128 * 1024 * 1024,
  maxXmlPartBytes: 16 * 1024 * 1024,
  maxImageBytes: 32 * 1024 * 1024,
  maxSingleImageBytes: 8 * 1024 * 1024,
  maxEntryTargets: 50,
} as const;

export const ODF_ENTRY_PREFIX = "entry:";
const UTF8 = new TextDecoder("utf-8");

export type OdfKind = "odt" | "odp";

export interface OdfEmbeddedFile {
  readonly path: string;
  readonly size: number;
}

export class OdfEncryptedError extends Error {
  constructor(message = "Password-protected OpenDocument files are not supported.") {
    super(message);
    this.name = "OdfEncryptedError";
  }
}

export class OdfInvalidError extends Error {
  constructor(message = "The file is not a readable OpenDocument file.") {
    super(message);
    this.name = "OdfInvalidError";
  }
}

export interface OdfPackage {
  readonly kindHint: OdfKind | null;
  has(path: string): boolean;
  size(path: string): number | undefined;
  readText(path: string, maxBytes?: number): Promise<string>;
  readXml(path: string, maxBytes?: number): Promise<Element>;
  readOptionalXml(path: string, maxBytes?: number): Promise<Element | null>;
  readBinary(path: string, maxBytes: number): Promise<Uint8Array>;
  embeddedFiles(): readonly OdfEmbeddedFile[];
  dispose(): Promise<void>;
}

export function normalizePartPath(path: string): string {
  const parts = path.replaceAll("\\", "/").replace(/^\/+/, "").split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

export function localNameOf(element: Element): string {
  const raw = element.localName || element.tagName || "";
  const colon = raw.indexOf(":");
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

export function childElements(parent: Element): Element[] {
  return Array.from(parent.children);
}

export function childrenByLocalName(parent: Element, name: string): Element[] {
  return childElements(parent).filter((child) => localNameOf(child) === name);
}

export function firstChildByLocalName(parent: Element, name: string): Element | undefined {
  for (const child of Array.from(parent.children)) {
    if (localNameOf(child) === name) return child;
  }
  return undefined;
}

export function attrByLocalName(element: Element, name: string): string | null {
  const direct = element.getAttribute(name);
  if (direct !== null) return direct;
  const attrs = element.attributes;
  for (let i = 0; i < attrs.length; i += 1) {
    const attr = attrs[i]!;
    const raw = attr.localName || attr.name;
    const colon = raw.indexOf(":");
    const local = colon >= 0 ? raw.slice(colon + 1) : raw;
    if (local === name) return attr.value;
  }
  return null;
}

export function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^(?:https?:|mailto:|tel:)/i.test(trimmed);
}

function kindFromMime(mime: string | null | undefined): OdfKind | null {
  if (!mime) return null;
  const lower = mime.trim().toLowerCase();
  if (lower.startsWith("application/vnd.oasis.opendocument.text")) return "odt";
  if (lower.startsWith("application/vnd.oasis.opendocument.presentation")) return "odp";
  return null;
}

function isOtherOdfMime(mime: string | null | undefined): boolean {
  if (!mime) return false;
  const lower = mime.trim().toLowerCase();
  return lower.startsWith("application/vnd.oasis.opendocument.") && kindFromMime(lower) === null;
}

export async function openOdfPackage(file: File, signal: AbortSignal): Promise<OdfPackage> {
  if (signal.aborted) throw abortError();
  if (file.size > ODF_LIMITS.maxInputBytes) {
    throw new ViewerError("resource-limit", "The OpenDocument file exceeds safety limits.");
  }
  if (file.size < 30) {
    throw new OdfInvalidError("The file is too small to be an OpenDocument package.");
  }
  const head = await readBlob(file.slice(0, 4), signal);
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) {
    throw new OdfInvalidError("The file is not a ZIP-based OpenDocument package.");
  }

  let zip: BookZip;
  try {
    zip = await openBookZip(file, signal, { maxEntryBytes: Infinity });
  } catch (error) {
    if (error instanceof ProtectedBookError) throw new OdfEncryptedError();
    throw error;
  }

  const exactByLower = new Map<string, string>();
  for (const name of zip.entries.keys()) {
    exactByLower.set(normalizePartPath(name).toLowerCase(), name);
  }
  const lookup = (path: string) => exactByLower.get(normalizePartPath(path).toLowerCase());

  const readText = async (path: string, maxBytes = ODF_LIMITS.maxXmlPartBytes): Promise<string> => {
    const entryName = lookup(path);
    if (!entryName) throw new OdfInvalidError(`Missing required OpenDocument part: ${path}`);
    const bytes = await zip.read(entryName, maxBytes, signal);
    return UTF8.decode(bytes).replace(/^\ufeff/, "");
  };

  const readXml = async (path: string, maxBytes = ODF_LIMITS.maxXmlPartBytes): Promise<Element> => {
    const text = await readText(path, maxBytes);
    const doc = parseXmlDocument(text, "application/xml");
    const root = doc.documentElement;
    if (!root || doc.querySelector("parsererror")) {
      throw new OdfInvalidError(`Malformed XML in ${path}.`);
    }
    return root;
  };

  const readOptionalXml = async (path: string, maxBytes = ODF_LIMITS.maxXmlPartBytes): Promise<Element | null> => {
    if (!lookup(path)) return null;
    try {
      return await readXml(path, maxBytes);
    } catch (error) {
      if (isViewerAbortError(error)) throw error;
      return null;
    }
  };

  try {
    let kindHint: OdfKind | null = null;
    if (lookup("mimetype")) {
      const mimeText = (await readText("mimetype", 256)).trim();
      if (isOtherOdfMime(mimeText)) {
        throw new OdfInvalidError(`Unsupported OpenDocument media type: ${mimeText}`);
      }
      kindHint = kindFromMime(mimeText);
    }

    const manifestRoot = await readOptionalXml("META-INF/manifest.xml", 4 * 1024 * 1024);
    if (manifestRoot) {
      for (const entry of childrenByLocalName(manifestRoot, "file-entry")) {
        if (firstChildByLocalName(entry, "encryption-data")) {
          throw new OdfEncryptedError();
        }
        if (kindHint === null && attrByLocalName(entry, "full-path") === "/") {
          const mediaType = attrByLocalName(entry, "media-type");
          if (isOtherOdfMime(mediaType)) {
            throw new OdfInvalidError(`Unsupported OpenDocument media type: ${mediaType}`);
          }
          kindHint = kindFromMime(mediaType);
        }
      }
    }

    if (!lookup("content.xml")) {
      throw new OdfInvalidError("OpenDocument package is missing content.xml.");
    }

    const embeddedFiles = (): OdfEmbeddedFile[] => {
      const files: OdfEmbeddedFile[] = [];
      for (const [name, entry] of zip.entries) {
        if (entry.directory) continue;
        const lower = name.toLowerCase();
        if (lower === "mimetype" || lower.endsWith(".xml") || lower.endsWith(".rdf")) continue;
        files.push({ path: name, size: entry.uncompressedSize });
      }
      return files;
    };

    const readBinary = async (path: string, maxBytes: number): Promise<Uint8Array> => {
      const entryName = lookup(path);
      if (!entryName) throw new OdfInvalidError(`Missing OpenDocument resource: ${path}`);
      return zip.read(entryName, maxBytes, signal);
    };

    return {
      kindHint,
      has: (path) => lookup(path) !== undefined,
      size: (path) => {
        const entryName = lookup(path);
        return entryName ? zip.entries.get(entryName)?.uncompressedSize : undefined;
      },
      readText,
      readXml,
      readOptionalXml,
      readBinary,
      embeddedFiles,
      dispose: () => zip.dispose(),
    };
  } catch (error) {
    await zip.dispose();
    throw error;
  }
}

export function odfEmbeddedEntryTargets(files: readonly OdfEmbeddedFile[]): {
  targets: TargetEntry[];
  truncated: boolean;
} {
  const targets: TargetEntry[] = [];
  let truncated = false;
  for (const file of files) {
    if (targets.length >= ODF_LIMITS.maxEntryTargets) {
      truncated = true;
      break;
    }
    targets.push({ id: `${ODF_ENTRY_PREFIX}${file.path}`, title: file.path, kind: "entry", size: file.size });
  }
  return { targets, truncated };
}

export async function readOdfEmbeddedEntry(
  file: File,
  signal: AbortSignal,
  params: { readonly entry: string; readonly maxBytes: number },
  pluginId: string,
): Promise<ExtractedEntryFile> {
  let pkg: OdfPackage | undefined;
  try {
    pkg = await openOdfPackage(file, signal);
    const files = pkg.embeddedFiles();
    const raw = params.entry.startsWith(ODF_ENTRY_PREFIX) ? params.entry.slice(ODF_ENTRY_PREFIX.length) : params.entry;
    const normalized = normalizePartPath(raw).toLowerCase();
    let match = files.find((item) => normalizePartPath(item.path).toLowerCase() === normalized);
    if (!match) {
      const base = normalized.slice(normalized.lastIndexOf("/") + 1);
      const byBase = files.filter((item) => normalizePartPath(item.path).toLowerCase().endsWith(`/${base}`));
      if (byBase.length === 1) match = byBase[0];
    }
    if (!match) {
      throw new AgentError("target-not-found", `OpenDocument embedded file not found: "${params.entry}".`, { pluginId });
    }
    if (match.size > params.maxBytes) {
      throw new AgentError(
        "resource-limit",
        `OpenDocument embedded file "${match.path}" exceeds the ${params.maxBytes} byte extraction limit.`,
        { pluginId },
      );
    }
    const bytes = await pkg.readBinary(match.path, params.maxBytes);
    return { name: match.path.slice(match.path.lastIndexOf("/") + 1), bytes };
  } catch (error) {
    return mapOdfAgentError(error, pluginId);
  } finally {
    await pkg?.dispose();
  }
}

export function mapOdfAgentError(error: unknown, pluginId: string): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof OdfEncryptedError || error instanceof ProtectedBookError) {
    throw new AgentError("encrypted-file", "Password-protected OpenDocument files are not supported.", {
      pluginId,
      cause: error,
    });
  }
  if (error instanceof ViewerError && error.code === "resource-limit") {
    throw new AgentError("resource-limit", "The OpenDocument file exceeds safety limits.", {
      pluginId,
      cause: error,
    });
  }
  throw new AgentError("invalid-file", "The file is not a readable OpenDocument file.", {
    pluginId,
    cause: error,
  });
}
