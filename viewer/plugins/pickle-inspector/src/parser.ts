import { BinaryCursor, FileByteSource, type ByteSource } from "@anyfile/dev-binary-core";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import { BlobReader, ZipReader, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";

/** Raw pickle streams above this size are rejected instead of scanned. */
export const MAX_PICKLE_BYTES = 256 * 1024 * 1024;
/** The scanner stops after this many opcodes and marks the result truncated. */
export const MAX_PICKLE_OPCODES = 20_000;
/** ZIP checkpoints may list at most this many entries in the summary. */
export const MAX_ARCHIVE_ENTRIES = 1_000;
/** The pickled entry inside a ZIP checkpoint is read up to this size. */
export const MAX_ARCHIVE_ENTRY_BYTES = 64 * 1024 * 1024;
const ARGUMENT_PREVIEW_BYTES = 64;
const MAX_LINE_BYTES = 64 * 1024;

export type PickleContainer = "pickle" | "zip-checkpoint";

export interface PickleGlobalReference {
  readonly module: string;
  readonly name: string;
}

export interface PickleOpcode {
  readonly offset: number;
  readonly name: string;
  readonly argument?: string;
  /** Decoded string literal, used only to resolve STACK_GLOBAL operands. */
  readonly literal?: string;
  /** Resolved GLOBAL/INST/STACK_GLOBAL reference. */
  readonly global?: PickleGlobalReference;
}

export interface PickleGlobal {
  readonly module: string;
  readonly name: string;
  readonly count: number;
  readonly suspicious: boolean;
}

export interface PickleArchiveEntry {
  readonly name: string;
  readonly size: number;
  readonly compressedSize: number;
}

export interface PickleDocument {
  readonly container: PickleContainer;
  readonly protocol: number;
  readonly opcodes: readonly PickleOpcode[];
  readonly opcodeCount: number;
  readonly complete: boolean;
  readonly scanTruncated: boolean;
  readonly globals: readonly PickleGlobal[];
  readonly globalCount: number;
  readonly suspiciousCount: number;
  readonly memoCount: number;
  readonly tensorRebuildCount: number;
  readonly archivePath?: string;
  readonly archiveEntries?: readonly PickleArchiveEntry[];
  readonly archiveEntryCount?: number;
}

type ArgumentKind =
  | "none"
  | "uint1"
  | "uint2"
  | "uint4"
  | "uint8"
  | "int4"
  | "float8"
  | "line"
  | "lineInt"
  | "pair"
  | "text1"
  | "text4"
  | "text8"
  | "bytes1"
  | "bytes4"
  | "bytes8";

const OPCODE_ROWS: readonly (readonly [number, string, ArgumentKind])[] = [
  [0x49, "INT", "lineInt"], [0x4a, "BININT", "int4"], [0x4b, "BININT1", "uint1"],
  [0x4d, "BININT2", "uint2"], [0x4c, "LONG", "lineInt"], [0x8a, "LONG1", "bytes1"],
  [0x8b, "LONG4", "bytes4"], [0x53, "STRING", "line"], [0x54, "BINSTRING", "text4"],
  [0x55, "SHORT_BINSTRING", "text1"], [0x42, "BINBYTES", "bytes4"], [0x43, "SHORT_BINBYTES", "bytes1"],
  [0x8e, "BINBYTES8", "bytes8"], [0x96, "BYTEARRAY8", "bytes8"], [0x97, "NEXT_BUFFER", "none"],
  [0x98, "READONLY_BUFFER", "none"], [0x4e, "NONE", "none"], [0x88, "NEWTRUE", "none"],
  [0x89, "NEWFALSE", "none"], [0x56, "UNICODE", "line"], [0x8c, "SHORT_BINUNICODE", "text1"],
  [0x58, "BINUNICODE", "text4"], [0x8d, "BINUNICODE8", "text8"], [0x46, "FLOAT", "line"],
  [0x47, "BINFLOAT", "float8"], [0x5d, "EMPTY_LIST", "none"], [0x61, "APPEND", "none"],
  [0x65, "APPENDS", "none"], [0x6c, "LIST", "none"], [0x29, "EMPTY_TUPLE", "none"],
  [0x74, "TUPLE", "none"], [0x85, "TUPLE1", "none"], [0x86, "TUPLE2", "none"],
  [0x87, "TUPLE3", "none"], [0x7d, "EMPTY_DICT", "none"], [0x64, "DICT", "none"],
  [0x73, "SETITEM", "none"], [0x75, "SETITEMS", "none"], [0x8f, "EMPTY_SET", "none"],
  [0x90, "ADDITEMS", "none"], [0x91, "FROZENSET", "none"], [0x30, "POP", "none"],
  [0x32, "DUP", "none"], [0x28, "MARK", "none"], [0x31, "POP_MARK", "none"],
  [0x67, "GET", "lineInt"], [0x68, "BINGET", "uint1"], [0x6a, "LONG_BINGET", "uint4"],
  [0x70, "PUT", "lineInt"], [0x71, "BINPUT", "uint1"], [0x72, "LONG_BINPUT", "uint4"],
  [0x94, "MEMOIZE", "none"], [0x82, "EXT1", "uint1"], [0x83, "EXT2", "uint2"],
  [0x84, "EXT4", "int4"], [0x63, "GLOBAL", "pair"], [0x93, "STACK_GLOBAL", "none"],
  [0x52, "REDUCE", "none"], [0x62, "BUILD", "none"], [0x69, "INST", "pair"],
  [0x6f, "OBJ", "none"], [0x81, "NEWOBJ", "none"], [0x92, "NEWOBJ_EX", "none"],
  [0x80, "PROTO", "uint1"], [0x2e, "STOP", "none"], [0x95, "FRAME", "uint8"],
  [0x50, "PERSID", "line"], [0x51, "BINPERSID", "none"],
];

const OPCODE_SPECS = new Map(OPCODE_ROWS.map(([code, name, argument]) => [code, { name, argument }]));

const MEMO_WRITES = new Set(["BINPUT", "LONG_BINPUT", "PUT", "MEMOIZE"]);
const STACK_GLOBAL_SKIP = new Set(["MEMOIZE", "BINPUT", "LONG_BINPUT", "PUT"]);
const SUSPICIOUS_MODULES = new Set([
  "os", "posix", "nt", "subprocess", "pty", "shutil", "socket", "ctypes", "importlib", "runpy", "webbrowser", "tempfile", "resource", "signal",
]);
const SUSPICIOUS_BUILTINS = new Set(["eval", "exec", "compile", "__import__", "open", "breakpoint", "input"]);

/** Heuristic warning only: lists callables commonly abused by malicious pickles. */
export function isSuspiciousGlobal(module: string, name: string): boolean {
  if (SUSPICIOUS_MODULES.has(module)) return true;
  if (module === "builtins" || module === "__builtin__") return SUSPICIOUS_BUILTINS.has(name);
  if (module === "pickle" || module === "marshal") return name.startsWith("load") || name === "Unpickler";
  return false;
}

function isTensorRebuild(name: string): boolean {
  return name.startsWith("_rebuild_tensor") || name.startsWith("_rebuild_parameter");
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes).replace(/\r/g, "\\r").replace(/\n/g, "\\n");
}

function previewText(text: string): string {
  return text.length > ARGUMENT_PREVIEW_BYTES ? `${text.slice(0, ARGUMENT_PREVIEW_BYTES)}…` : text;
}

async function readUint(cursor: BinaryCursor, width: number): Promise<number> {
  const bytes = await cursor.readBytes(width);
  if (width === 8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
    const value = view.getBigUint64(0, true);
    return value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(value);
  }
  let value = 0;
  for (let index = width - 1; index >= 0; index -= 1) value = value * 256 + bytes[index]!;
  return value;
}

async function readLineBytes(cursor: BinaryCursor): Promise<Uint8Array> {
  const bytes: number[] = [];
  for (;;) {
    const byte = await cursor.readByte();
    if (byte === 0x0a) return Uint8Array.from(bytes);
    bytes.push(byte);
    if (bytes.length > MAX_LINE_BYTES) throw new ViewerError("resource-limit", "A pickle text argument is too long.");
  }
}

interface ParsedArgument {
  readonly text?: string;
  readonly literal?: string;
  readonly global?: PickleGlobalReference;
  readonly number?: number;
}

async function readSizedText(cursor: BinaryCursor, width: number): Promise<ParsedArgument> {
  const length = await readUint(cursor, width);
  if (length > cursor.remaining) throw new ViewerError("invalid-file", "A pickle string length exceeds the file.");
  const previewLength = Math.min(length, ARGUMENT_PREVIEW_BYTES);
  const preview = decodeText(await cursor.readBytes(previewLength));
  cursor.skip(length - previewLength);
  const text = length === 0 ? '""' : `"${previewText(preview)}"`;
  return { text: length > previewLength ? `${text} (${length} bytes)` : text, ...(length <= ARGUMENT_PREVIEW_BYTES ? { literal: preview } : {}) };
}

async function readSizedBytes(cursor: BinaryCursor, width: number): Promise<ParsedArgument> {
  const length = await readUint(cursor, width);
  if (length > cursor.remaining) throw new ViewerError("invalid-file", "A pickle byte string length exceeds the file.");
  cursor.skip(length);
  return { text: `${length} bytes` };
}

async function readArgument(cursor: BinaryCursor, kind: ArgumentKind): Promise<ParsedArgument> {
  switch (kind) {
    case "none":
      return {};
    case "uint1":
    case "uint2":
    case "uint4":
    case "uint8": {
      const value = await readUint(cursor, Number(kind.slice(4)));
      return { text: String(value), number: value };
    }
    case "int4": {
      const bytes = await cursor.readBytes(4);
      const value = new DataView(bytes.buffer, bytes.byteOffset, 4).getInt32(0, true);
      return { text: String(value), number: value };
    }
    case "float8": {
      const bytes = await cursor.readBytes(8);
      return { text: String(new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, false)) };
    }
    case "line":
    case "lineInt": {
      const text = decodeText(await readLineBytes(cursor));
      const trimmed = text.trim();
      return { text: trimmed, ...(trimmed.length <= ARGUMENT_PREVIEW_BYTES ? { literal: trimmed } : {}), ...(kind === "lineInt" ? { number: Number(trimmed) } : {}) };
    }
    case "pair": {
      const moduleName = decodeText(await readLineBytes(cursor)).trim();
      const name = decodeText(await readLineBytes(cursor)).trim();
      return { text: `${moduleName}.${name}`, global: { module: moduleName, name } };
    }
    case "text1":
      return readSizedText(cursor, 1);
    case "text4":
      return readSizedText(cursor, 4);
    case "text8":
      return readSizedText(cursor, 8);
    case "bytes1":
      return readSizedBytes(cursor, 1);
    case "bytes4":
      return readSizedBytes(cursor, 4);
    case "bytes8":
      return readSizedBytes(cursor, 8);
  }
}

function resolveStackGlobal(opcodes: readonly PickleOpcode[]): PickleGlobalReference | undefined {
  const literals: string[] = [];
  for (let index = opcodes.length - 1; index >= 0 && literals.length < 2; index -= 1) {
    const opcode = opcodes[index]!;
    if (opcode.literal !== undefined) {
      literals.push(opcode.literal);
      continue;
    }
    if (STACK_GLOBAL_SKIP.has(opcode.name)) continue;
    return undefined;
  }
  return literals.length === 2 ? { module: literals[1]!, name: literals[0]! } : undefined;
}

function aggregateGlobals(opcodes: readonly PickleOpcode[]) {
  const counts = new Map<string, { module: string; name: string; count: number }>();
  let globalCount = 0;
  let suspiciousCount = 0;
  let tensorRebuildCount = 0;
  for (const opcode of opcodes) {
    const reference = opcode.global;
    if (!reference) continue;
    globalCount += 1;
    if (isSuspiciousGlobal(reference.module, reference.name)) suspiciousCount += 1;
    if (isTensorRebuild(reference.name)) tensorRebuildCount += 1;
    const key = `${reference.module}\u0000${reference.name}`;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { ...reference, count: 1 });
  }
  const globals: PickleGlobal[] = [...counts.values()]
    .map((entry) => ({ ...entry, suspicious: isSuspiciousGlobal(entry.module, entry.name) }))
    .sort((a, b) => (Number(b.suspicious) - Number(a.suspicious)) || (b.count - a.count)
      || (a.module === b.module ? 0 : a.module < b.module ? -1 : 1)
      || (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));
  return { globals, globalCount, suspiciousCount, tensorRebuildCount };
}

/** Scans a bounded pickle opcode stream. Never instantiates or executes anything. */
export async function scanPickleBytes(source: ByteSource, signal: AbortSignal): Promise<PickleDocument> {
  if (signal.aborted) throw abortError();
  const cursor = new BinaryCursor(source, 0, source.size, 64 * 1024);
  const opcodes: PickleOpcode[] = [];
  let protocol: number | null = null;
  let memoCount = 0;
  let complete = false;
  let scanTruncated = false;
  try {
    while (cursor.position < cursor.end) {
      if (opcodes.length >= MAX_PICKLE_OPCODES) {
        scanTruncated = true;
        break;
      }
      if (signal.aborted) throw abortError();
      const offset = cursor.position;
      const code = await cursor.readByte();
      const spec = OPCODE_SPECS.get(code);
      if (!spec) throw new ViewerError("invalid-file", `Unknown pickle opcode 0x${code.toString(16)} at offset ${offset}.`);
      const parsed = await readArgument(cursor, spec.argument);
      const global = parsed.global ?? (spec.name === "STACK_GLOBAL" ? resolveStackGlobal(opcodes) : undefined);
      const opcode: PickleOpcode = {
        offset,
        name: spec.name,
        ...(parsed.text !== undefined ? { argument: parsed.text } : {}),
        ...(parsed.literal !== undefined ? { literal: parsed.literal } : {}),
        ...(global !== undefined ? { global } : {}),
      };
      opcodes.push(opcode);
      if (spec.name === "PROTO") protocol = parsed.number ?? null;
      if (MEMO_WRITES.has(spec.name)) memoCount += 1;
      if (spec.name === "STOP") {
        complete = true;
        break;
      }
    }
  } catch (error) {
    if (error instanceof ViewerError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ViewerError("invalid-file", "The pickle opcode stream is truncated or malformed.", { cause: error });
  }
  if (opcodes.length === 0) throw new ViewerError("invalid-file", "The file is empty or contains no pickle opcodes.");
  if (!complete && !scanTruncated) throw new ViewerError("invalid-file", "The pickle stream ends without a STOP opcode.");
  const { globals, globalCount, suspiciousCount, tensorRebuildCount } = aggregateGlobals(opcodes);
  return {
    container: "pickle",
    protocol: protocol ?? 0,
    opcodes,
    opcodeCount: opcodes.length,
    complete,
    scanTruncated,
    globals,
    globalCount,
    suspiciousCount,
    memoCount,
    tensorRebuildCount,
  };
}

function bytesSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.byteLength, async read(start, length) { return bytes.slice(start, start + length); } };
}

async function readEntryBytes(entry: FileEntry, signal: AbortSignal): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      total += chunk.byteLength;
      if (total > MAX_ARCHIVE_ENTRY_BYTES) throw new ViewerError("resource-limit", "The pickled archive entry exceeds the 64 MiB limit.");
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      chunks.push(copy);
    },
  });
  await entry.getData(output, { signal });
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readZipCheckpoint(file: Blob, signal: AbortSignal): Promise<PickleDocument> {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false, useCompressionStream: true });
  try {
    const entries: PickleArchiveEntry[] = [];
    let entryCount = 0;
    let pickleEntry: FileEntry | undefined;
    for await (const entry of reader.getEntriesGenerator()) {
      if (signal.aborted) throw abortError();
      entryCount += 1;
      if (entry.directory) continue;
      if (entries.length < MAX_ARCHIVE_ENTRIES) {
        entries.push({ name: entry.filename, size: entry.uncompressedSize, compressedSize: entry.compressedSize });
      }
      if (!pickleEntry && /(^|\/)data\.pkl$/i.test(entry.filename)) pickleEntry = entry;
    }
    if (!pickleEntry) throw new ViewerError("invalid-file", "The ZIP archive does not contain a data.pkl entry.");
    if (pickleEntry.uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
      throw new ViewerError("resource-limit", "The pickled archive entry exceeds the 64 MiB limit.");
    }
    const document = await scanPickleBytes(bytesSource(await readEntryBytes(pickleEntry, signal)), signal);
    return {
      ...document,
      container: "zip-checkpoint",
      archivePath: pickleEntry.filename,
      archiveEntries: entries,
      archiveEntryCount: entryCount,
    };
  } catch (error) {
    if (error instanceof ViewerError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ViewerError("invalid-file", "The ZIP checkpoint could not be read.", { cause: error });
  } finally {
    await reader.close().catch(() => undefined);
  }
}

/** Reads a pickle stream or a ZIP checkpoint whose `data.pkl` is pickled. */
export async function loadPickleDocument(file: File, signal: AbortSignal): Promise<PickleDocument> {
  if (signal.aborted) throw abortError();
  if (file.size === 0) throw new ViewerError("invalid-file", "The file is empty.");
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signal.aborted) throw abortError();
  if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) return readZipCheckpoint(file, signal);
  if (file.size > MAX_PICKLE_BYTES) throw new ViewerError("resource-limit", "The pickle exceeds the 256 MiB limit.");
  return scanPickleBytes(new FileByteSource(file, signal), signal);
}
