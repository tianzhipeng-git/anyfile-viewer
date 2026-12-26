import {
  AgentError,
  HARD_READ_MAX_BYTES,
  ViewerError,
  abortError,
  escapeMarkdownCell,
  isViewerAbortError,
  paginateLines,
  paginateText,
  type ExtractContext,
  type ExtractedEntryFile,
  type ReadParams,
  type ReadResult,
  type TargetEntry,
} from "@anyfile/viewer-protocol";
import { openBookZip, ProtectedBookError, type BookZip } from "@anyfile/archive-metadata-viewer/zip-source";
import { parseXmlDocument } from "@anyfile/runtime-assets/xml";

export const OOXML_LIMITS = {
  maxInputBytes: 128 * 1024 * 1024,
  maxXmlPartBytes: 16 * 1024 * 1024,
} as const;

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const ENCRYPTED_PACKAGE_UTF16 = encodeUtf16Le("EncryptedPackage");
const ENCRYPTION_INFO_UTF16 = encodeUtf16Le("EncryptionInfo");
const UTF8 = new TextDecoder("utf-8");

export interface OoxmlRelationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly external: boolean;
}

export interface OoxmlProperties {
  readonly title?: string;
  readonly subject?: string;
  readonly creator?: string;
  readonly keywords?: string;
  readonly description?: string;
  readonly lastModifiedBy?: string;
  readonly created?: string;
  readonly modified?: string;
  readonly revision?: string;
  readonly application?: string;
  readonly company?: string;
}

export interface OoxmlPackage {
  has(path: string): boolean;
  entries(): readonly string[];
  readText(path: string, maxBytes?: number): Promise<string>;
  readXml(path: string, maxBytes?: number): Promise<Element>;
  readOptionalXml(path: string, maxBytes?: number): Promise<Element | null>;
  /** Non-XML package parts (media, embedded objects, thumbnails) available to `openEntry`. */
  embeddedFiles(): readonly OoxmlEmbeddedFile[];
  readBinary(path: string, maxBytes: number): Promise<Uint8Array>;
  relationships(partPath?: string): Promise<readonly OoxmlRelationship[]>;
  readProperties(): Promise<OoxmlProperties>;
  dispose(): Promise<void>;
}

export interface OoxmlEmbeddedFile {
  readonly path: string;
  readonly size: number;
}

export const OOXML_ENTRY_PREFIX = "entry:";
const MAX_ENTRY_TARGETS = 50;

function encodeUtf16Le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = code >> 8;
  }
  return out;
}

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

function isOle2Header(bytes: Uint8Array): boolean {
  if (bytes.length < OLE2_MAGIC.length) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i += 1) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function isZipHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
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

export function resolvePartTarget(basePart: string | undefined, target: string): string {
  const cleaned = target.replaceAll("\\", "/").split("#")[0] ?? "";
  if (cleaned.startsWith("/")) return normalizePartPath(cleaned);
  if (!basePart) return normalizePartPath(cleaned);
  const slash = basePart.lastIndexOf("/");
  const dir = slash >= 0 ? basePart.slice(0, slash + 1) : "";
  return normalizePartPath(dir + cleaned);
}

export function relsPathForPart(partPath?: string): string {
  if (!partPath) return "_rels/.rels";
  const normalized = normalizePartPath(partPath);
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return `_rels/${normalized}.rels`;
  return `${normalized.slice(0, slash)}/_rels/${normalized.slice(slash + 1)}.rels`;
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

export function descendantsByLocalName(root: Element, name: string): Element[] {
  const result: Element[] = [];
  const stack: Element[] = Array.from(root.children).reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (localNameOf(current) === name) result.push(current);
    const children = current.children;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i]!);
    }
  }
  return result;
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

export function relIdOf(element: Element): string | null {
  const direct = element.getAttribute("r:id");
  if (direct !== null) return direct;
  const attrs = element.attributes;
  for (let i = 0; i < attrs.length; i += 1) {
    const attr = attrs[i]!;
    if (attr.name.endsWith(":id") && attr.name !== "xml:id") return attr.value;
  }
  return element.getAttribute("id");
}

export function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^(?:https?:|mailto:|tel:)/i.test(trimmed);
}

export function mapOoxmlError(error: unknown, pluginId: string, label: string): never {
  if (error instanceof AgentError || isViewerAbortError(error)) throw error;
  if (error instanceof ProtectedBookError) {
    throw new AgentError("encrypted-file", `Password-protected ${label} files are not supported.`, {
      pluginId,
      cause: error,
    });
  }
  if (error instanceof ViewerError && error.code === "resource-limit") {
    throw new AgentError("resource-limit", `The ${label} file exceeds safety limits.`, {
      pluginId,
      cause: error,
    });
  }
  throw new AgentError("invalid-file", `The file is not a readable ${label} file.`, {
    pluginId,
    cause: error,
  });
}

export async function openOoxmlPackage(
  context: ExtractContext,
  pluginId: string,
  label: string,
): Promise<OoxmlPackage> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > OOXML_LIMITS.maxInputBytes) {
    throw new AgentError("resource-limit", `The ${label} file exceeds safety limits.`, { pluginId });
  }
  const head = await context.source.read(0, 8, context.signal);
  if (isOle2Header(head)) {
    const probeLen = Math.min(context.source.size, 64 * 1024);
    const probe = await context.source.read(0, probeLen, context.signal);
    if (containsBytes(probe, ENCRYPTED_PACKAGE_UTF16) || containsBytes(probe, ENCRYPTION_INFO_UTF16)) {
      throw new AgentError("encrypted-file", `Password-protected ${label} files are not supported.`, { pluginId });
    }
    throw new AgentError("invalid-file", `The file is not a readable ${label} file.`, { pluginId });
  }
  if (!isZipHeader(head)) {
    throw new AgentError("invalid-file", `The file is not a readable ${label} file.`, { pluginId });
  }

  let zip: BookZip;
  try {
    zip = await openBookZip(context.file, context.signal, { maxEntryBytes: Infinity });
  } catch (error) {
    return mapOoxmlError(error, pluginId, label);
  }

  const exactByLower = new Map<string, string>();
  const allEntries: string[] = [];
  for (const name of zip.entries.keys()) {
    allEntries.push(name);
    exactByLower.set(normalizePartPath(name).toLowerCase(), name);
  }

  const lookup = (path: string) => exactByLower.get(normalizePartPath(path).toLowerCase());

  const readText = async (path: string, maxBytes = OOXML_LIMITS.maxXmlPartBytes): Promise<string> => {
    const entryName = lookup(path);
    if (!entryName) {
      throw new AgentError("invalid-file", `Missing required ${label} part: ${path}`, { pluginId });
    }
    const bytes = await zip.read(entryName, maxBytes, context.signal);
    return UTF8.decode(bytes).replace(/^\ufeff/, "");
  };

  const readXml = async (path: string, maxBytes = OOXML_LIMITS.maxXmlPartBytes): Promise<Element> => {
    const text = await readText(path, maxBytes);
    const doc = parseXmlDocument(text, "application/xml");
    const root = doc.documentElement;
    if (!root || doc.querySelector("parsererror")) {
      throw new AgentError("invalid-file", `Malformed XML in ${path}.`, { pluginId });
    }
    return root;
  };

  const readOptionalXml = async (path: string, maxBytes = OOXML_LIMITS.maxXmlPartBytes): Promise<Element | null> => {
    if (!lookup(path)) return null;
    try {
      return await readXml(path, maxBytes);
    } catch (error) {
      if (isViewerAbortError(error)) throw error;
      return null;
    }
  };

  const embeddedFiles = (): OoxmlEmbeddedFile[] => {
    const files: OoxmlEmbeddedFile[] = [];
    for (const [name, entry] of zip.entries) {
      if (entry.directory || /\.(?:xml|rels)$/i.test(name)) continue;
      files.push({ path: name, size: entry.uncompressedSize });
    }
    return files;
  };

  const readBinary = async (path: string, maxBytes: number): Promise<Uint8Array> => {
    const entryName = lookup(path);
    if (!entryName) {
      throw new AgentError("target-not-found", `Missing ${label} part: ${path}`, { pluginId });
    }
    return zip.read(entryName, maxBytes, context.signal);
  };

  const relationships = async (partPath?: string): Promise<readonly OoxmlRelationship[]> => {
    const relsRoot = await readOptionalXml(relsPathForPart(partPath));
    if (!relsRoot) return [];
    const list: OoxmlRelationship[] = [];
    for (const rel of childrenByLocalName(relsRoot, "Relationship")) {
      const id = attrByLocalName(rel, "Id") ?? "";
      const type = attrByLocalName(rel, "Type") ?? "";
      const rawTarget = attrByLocalName(rel, "Target") ?? "";
      const external = (attrByLocalName(rel, "TargetMode") ?? "").toLowerCase() === "external";
      if (!id || !rawTarget) continue;
      list.push({
        id,
        type,
        target: external ? rawTarget : resolvePartTarget(partPath, rawTarget),
        external,
      });
    }
    return list;
  };

  const readProperties = async (): Promise<OoxmlProperties> => {
    const props: Record<string, string> = {};
    const pkgRels = await relationships();
    const coreTarget =
      pkgRels.find((rel) => rel.type.endsWith("/metadata/core-properties"))?.target ?? "docProps/core.xml";
    const appTarget =
      pkgRels.find((rel) => rel.type.endsWith("/extended-properties"))?.target ?? "docProps/app.xml";

    const core = await readOptionalXml(coreTarget);
    if (core) {
      for (const field of [
        "title",
        "subject",
        "creator",
        "keywords",
        "description",
        "lastModifiedBy",
        "created",
        "modified",
        "revision",
      ] as const) {
        const value = firstChildByLocalName(core, field)?.textContent?.trim();
        if (value) props[field] = value;
      }
    }

    const app = await readOptionalXml(appTarget);
    if (app) {
      const application = firstChildByLocalName(app, "Application")?.textContent?.trim();
      if (application) props.application = application;
      const company = firstChildByLocalName(app, "Company")?.textContent?.trim();
      if (company) props.company = company;
    }

    return props;
  };

  return {
    has: (path) => lookup(path) !== undefined,
    entries: () => allEntries,
    readText,
    readXml,
    readOptionalXml,
    embeddedFiles,
    readBinary,
    relationships,
    readProperties,
    dispose: () => zip.dispose(),
  };
}

export function embeddedEntryTargets(files: readonly OoxmlEmbeddedFile[]): {
  targets: TargetEntry[];
  truncated: boolean;
} {
  const targets: TargetEntry[] = [];
  let truncated = false;
  for (const file of files) {
    if (targets.length >= MAX_ENTRY_TARGETS) {
      truncated = true;
      break;
    }
    targets.push({ id: `${OOXML_ENTRY_PREFIX}${file.path}`, title: file.path, kind: "entry", size: file.size });
  }
  return { targets, truncated };
}

function resolveEmbeddedFile(
  files: readonly OoxmlEmbeddedFile[],
  entry: string,
): OoxmlEmbeddedFile | undefined {
  const raw = entry.startsWith(OOXML_ENTRY_PREFIX) ? entry.slice(OOXML_ENTRY_PREFIX.length) : entry;
  const normalized = normalizePartPath(raw).toLowerCase();
  const exact = files.find((file) => file.path.toLowerCase() === normalized);
  if (exact) return exact;
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  const byBase = files.filter((file) => file.path.toLowerCase().endsWith(`/${base}`));
  return byBase.length === 1 ? byBase[0] : undefined;
}

/** Extracts one non-XML package part (embedded object, media, thumbnail) for Agent `--entry`. */
export async function readEmbeddedEntry(
  context: ExtractContext,
  params: { readonly entry: string; readonly maxBytes: number },
  pluginId: string,
  label: string,
): Promise<ExtractedEntryFile> {
  let pkg: OoxmlPackage | undefined;
  try {
    pkg = await openOoxmlPackage(context, pluginId, label);
    const file = resolveEmbeddedFile(pkg.embeddedFiles(), params.entry);
    if (!file) {
      throw new AgentError("target-not-found", `${label} embedded file not found: "${params.entry}".`, { pluginId });
    }
    if (file.size > params.maxBytes) {
      throw new AgentError(
        "resource-limit",
        `${label} embedded file "${file.path}" exceeds the ${params.maxBytes} byte extraction limit.`,
        { pluginId },
      );
    }
    const bytes = await pkg.readBinary(file.path, params.maxBytes);
    return { name: file.path.slice(file.path.lastIndexOf("/") + 1), bytes };
  } catch (error) {
    return mapOoxmlError(error, pluginId, label);
  } finally {
    await pkg?.dispose();
  }
}

export function formatMarkdownTable(rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return "";
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return "";
  const pad = (row: readonly string[]) =>
    Array.from({ length: colCount }, (_, i) => escapeMarkdownCell(row[i] ?? ""));
  const header = `| ${pad(rows[0]!).join(" | ")} |`;
  const divider = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map((row) => `| ${pad(row).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

export function paginateMarkdown(text: string, params: ReadParams, pluginId: string): ReadResult {
  const maxBytes = Math.min(params.maxBytes, HARD_READ_MAX_BYTES);
  const needle = params.filter?.trim().toLowerCase();
  if (!needle) return paginateText(text, params.cursor, maxBytes, "markdown", pluginId);
  const lines = text.split("\n").filter((line) => line.toLowerCase().includes(needle));
  return { contentType: "markdown", ...paginateLines(lines, params.cursor, maxBytes, pluginId), filterApplied: true };
}
