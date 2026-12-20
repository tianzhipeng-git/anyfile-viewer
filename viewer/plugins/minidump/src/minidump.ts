import { ViewerError, abortError } from "@anyfile/viewer-protocol";

import {
  describeArchitecture,
  describeExceptionCode,
  describePlatform,
  describeStream,
  describeSuite,
  formatEpochSeconds,
  formatFiletime,
  hex,
} from "./descriptors";
import {
  MAX_FILE_BYTES,
  MAX_MEMORY_RANGES,
  MAX_MODULES,
  MAX_NAMES,
  MAX_NAME_BYTES,
  MAX_STREAMS,
  MAX_STREAM_BYTES,
  MAX_THREADS,
} from "./limits";
import type {
  MinidumpException,
  MinidumpMemoryMap,
  MinidumpMemoryRange,
  MinidumpModule,
  MinidumpProcess,
  MinidumpReport,
  MinidumpStream,
  MinidumpSystem,
  MinidumpThread,
} from "./model";

const HEADER_BYTES = 32;
const DIRECTORY_ENTRY_BYTES = 12;
const MODULE_BYTES = 108;
const THREAD_BYTES = 48;
const EXCEPTION_BYTES = 168;
const SYSTEM_INFO_BYTES = 56;
const MISC_INFO_BYTES = 24;
const NAME_READ_BATCH = 64;

const STREAM_TYPE = {
  threadList: 3,
  moduleList: 4,
  memoryList: 5,
  exception: 6,
  systemInfo: 7,
  memory64List: 9,
  miscInfo: 15,
  memoryInfoList: 16,
  threadNames: 24,
} as const;

const WANTED_STREAMS = new Set<number>([
  STREAM_TYPE.threadList,
  STREAM_TYPE.moduleList,
  STREAM_TYPE.memoryList,
  STREAM_TYPE.exception,
  STREAM_TYPE.systemInfo,
  STREAM_TYPE.memory64List,
  STREAM_TYPE.miscInfo,
  STREAM_TYPE.memoryInfoList,
  STREAM_TYPE.threadNames,
]);

interface StreamDescriptor {
  readonly type: number;
  readonly size: number;
  readonly rva: number;
}

interface StreamBody {
  readonly bytes: Uint8Array;
  readonly truncated: boolean;
}

function invalidFile(message: string): ViewerError {
  return new ViewerError("invalid-file", message);
}

function bytesView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function readRange(blob: Blob, signal: AbortSignal, offset: number, length: number): Promise<Uint8Array> {
  if (signal.aborted) throw abortError();
  if (length <= 0) return new Uint8Array(0);
  const buffer = await blob.slice(offset, offset + length).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Reads a MINIDUMP_STRING (UTF-16 byte length prefix followed by the buffer). */
async function readString(blob: Blob, signal: AbortSignal, rva: number, fileSize: number): Promise<string> {
  if (!Number.isSafeInteger(rva) || rva <= 0 || rva + 4 > fileSize) return "";
  const head = await readRange(blob, signal, rva, 4);
  if (head.byteLength < 4) return "";
  const length = Math.min(bytesView(head).getUint32(0, true), MAX_NAME_BYTES);
  if (length === 0 || rva + 4 + length > fileSize) return "";
  const body = await readRange(blob, signal, rva + 4, length);
  return new TextDecoder("utf-16le").decode(body).replace(/\0/g, "").trim();
}

function parseHeader(bytes: Uint8Array, fileSize: number) {
  if (bytes.byteLength < HEADER_BYTES) throw invalidFile("Minidump header is truncated.");
  const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (signature !== "MDMP") throw invalidFile("Missing MDMP signature.");
  const view = bytesView(bytes);
  const version = view.getUint32(4, true);
  const streamCount = view.getUint32(8, true);
  const directoryRva = view.getUint32(12, true);
  if (streamCount === 0) throw invalidFile("Minidump has no streams.");
  if (streamCount > MAX_STREAMS) throw new ViewerError("resource-limit", `Minidump declares ${streamCount} streams; the limit is ${MAX_STREAMS}.`);
  if (directoryRva < HEADER_BYTES || directoryRva + streamCount * DIRECTORY_ENTRY_BYTES > fileSize) {
    throw invalidFile("Minidump stream directory is out of bounds.");
  }
  return {
    version,
    streamCount,
    directoryRva,
    checksum: view.getUint32(16, true),
    timestamp: formatEpochSeconds(view.getUint32(20, true)),
    flags: hex(view.getBigUint64(24, true)),
  };
}

function readDirectory(bytes: Uint8Array, count: number): StreamDescriptor[] {
  const view = bytesView(bytes);
  const streams: StreamDescriptor[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = index * DIRECTORY_ENTRY_BYTES;
    streams.push({
      type: view.getUint32(offset, true),
      size: view.getUint32(offset + 4, true),
      rva: view.getUint32(offset + 8, true),
    });
  }
  return streams;
}

function describeStreams(descriptors: readonly StreamDescriptor[], fileSize: number): MinidumpStream[] {
  return descriptors.map((entry) => ({
    type: entry.type,
    name: describeStream(entry.type),
    size: entry.size,
    rva: entry.rva <= fileSize ? entry.rva : 0,
  }));
}

async function loadStreams(
  blob: Blob,
  signal: AbortSignal,
  descriptors: readonly StreamDescriptor[],
  fileSize: number,
  notices: string[],
): Promise<Map<number, StreamBody>> {
  const bodies = new Map<number, StreamBody>();
  for (const entry of descriptors) {
    if (!WANTED_STREAMS.has(entry.type) || bodies.has(entry.type)) continue;
    if (entry.size === 0) continue;
    const length = Math.min(entry.size, MAX_STREAM_BYTES);
    if (!Number.isSafeInteger(entry.rva) || entry.rva <= 0 || entry.rva + length > fileSize) {
      notices.push(`Stream ${describeStream(entry.type)} (type ${entry.type}) points outside the file and was ignored.`);
      continue;
    }
    bodies.set(entry.type, {
      bytes: await readRange(blob, signal, entry.rva, length),
      truncated: entry.size > length,
    });
  }
  return bodies;
}

function parseSystemInfo(stream: StreamBody, fileSize: number, blob: Blob, signal: AbortSignal): Promise<MinidumpSystem> {
  if (stream.bytes.byteLength < SYSTEM_INFO_BYTES) throw invalidFile("SystemInfo stream is truncated.");
  const view = bytesView(stream.bytes);
  const architecture = describeArchitecture(view.getUint16(0, true));
  const processorLevel = view.getUint16(2, true);
  const revision = view.getUint16(4, true);
  const processors = view.getUint16(6, true);
  const major = view.getUint32(8, true);
  const minor = view.getUint32(12, true);
  const build = view.getUint32(16, true);
  const platform = describePlatform(view.getUint32(20, true));
  const csdRva = view.getUint32(24, true);
  const suite = describeSuite(view.getUint16(28, true));
  return readString(blob, signal, csdRva, fileSize).then((servicePack) => ({
    architecture,
    processorLevel,
    processorRevision: `${revision >> 8}.${revision & 0xff}`,
    processors,
    platform,
    osVersion: `${major}.${minor}`,
    build,
    servicePack,
    suite,
  }));
}

function parseMiscInfo(stream: StreamBody): MinidumpProcess | undefined {
  const view = bytesView(stream.bytes);
  const declaredSize = stream.bytes.byteLength >= 4 ? view.getUint32(0, true) : 0;
  if (stream.bytes.byteLength < MISC_INFO_BYTES || declaredSize < MISC_INFO_BYTES) return undefined;
  return {
    pid: view.getUint32(8, true),
    createTime: formatEpochSeconds(view.getUint32(12, true)),
    userTime: formatDuration(view.getUint32(16, true)),
    kernelTime: formatDuration(view.getUint32(20, true)),
  };
}

function formatDuration(seconds: number): string {
  return seconds > 0 ? `${seconds.toFixed(0)}s` : "";
}

function parseException(stream: StreamBody): MinidumpException {
  if (stream.bytes.byteLength < EXCEPTION_BYTES) throw invalidFile("Exception stream is truncated.");
  const view = bytesView(stream.bytes);
  const code = view.getUint32(8, true);
  const parameterCount = Math.min(view.getUint32(32, true), 15);
  const parameters: string[] = [];
  for (let index = 0; index < parameterCount; index += 1) {
    parameters.push(hex(view.getBigUint64(40 + index * 8, true), 8));
  }
  return {
    threadId: view.getUint32(0, true),
    code: hex(code),
    codeName: describeExceptionCode(code),
    flags: hex(view.getUint32(12, true)),
    address: hex(view.getBigUint64(24, true), 8),
    parameters,
  };
}

async function parseThreadNames(stream: StreamBody, blob: Blob, signal: AbortSignal, fileSize: number): Promise<Map<number, string>> {
  const view = bytesView(stream.bytes);
  const names = new Map<number, string>();
  const count = Math.min(view.getUint32(0, true), MAX_NAMES, Math.floor((stream.bytes.byteLength - 4) / 8));
  for (let index = 0; index < count; index += 1) {
    const offset = 4 + index * 8;
    const threadId = view.getUint32(offset, true);
    const name = await readString(blob, signal, view.getUint32(offset + 4, true), fileSize);
    if (name) names.set(threadId, name);
  }
  return names;
}

function parseThreads(stream: StreamBody, names: Map<number, string>) {
  const view = bytesView(stream.bytes);
  const declared = view.getUint32(0, true);
  const available = Math.floor((stream.bytes.byteLength - 4) / THREAD_BYTES);
  const count = Math.min(declared, available, MAX_THREADS);
  const threads: MinidumpThread[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 4 + index * THREAD_BYTES;
    const id = view.getUint32(offset, true);
    threads.push({
      id,
      name: names.get(id) ?? "",
      suspendCount: view.getUint32(offset + 4, true),
      priority: view.getUint32(offset + 12, true),
      teb: hex(view.getBigUint64(offset + 16, true), 8),
      stackStart: hex(view.getBigUint64(offset + 24, true), 8),
      stackSize: view.getUint32(offset + 32, true),
    });
  }
  return { threads, threadCount: declared, truncated: count < declared };
}

async function parseModules(stream: StreamBody, blob: Blob, signal: AbortSignal, fileSize: number) {
  const view = bytesView(stream.bytes);
  const declared = view.getUint32(0, true);
  const available = Math.floor((stream.bytes.byteLength - 4) / MODULE_BYTES);
  const count = Math.min(declared, available, MAX_MODULES);
  const drafts: Array<Omit<MinidumpModule, "name"> & { nameRva: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 4 + index * MODULE_BYTES;
    const signature = view.getUint32(offset + 24, true);
    const fileVersion = signature === 0xfeef04bd
      ? [
        view.getUint32(offset + 32, true),
        view.getUint32(offset + 36, true),
      ].map((part) => `${part >>> 16}.${part & 0xffff}`).join(".")
      : "";
    drafts.push({
      base: hex(view.getBigUint64(offset, true), 8),
      size: view.getUint32(offset + 8, true),
      timestamp: formatEpochSeconds(view.getUint32(offset + 16, true)),
      version: fileVersion,
      nameRva: view.getUint32(offset + 20, true),
    });
  }
  const names: string[] = new Array(drafts.length).fill("");
  const nameLimit = Math.min(drafts.length, MAX_NAMES);
  for (let start = 0; start < nameLimit; start += NAME_READ_BATCH) {
    const end = Math.min(start + NAME_READ_BATCH, nameLimit);
    const batch = await Promise.all(drafts.slice(start, end).map((draft) =>
      readString(blob, signal, draft.nameRva, fileSize).catch(() => "")));
    batch.forEach((name, index) => { names[start + index] = name; });
  }
  const modules = drafts.map(({ base, size, timestamp, version }, index) => ({
    base, size, timestamp, version, name: names[index],
  }));
  return { modules, moduleCount: declared, truncated: count < declared || drafts.length > nameLimit };
}

function parseMemoryList(stream: StreamBody) {
  const view = bytesView(stream.bytes);
  const declared = view.getUint32(0, true);
  const available = Math.floor((stream.bytes.byteLength - 4) / 16);
  const count = Math.min(declared, available, MAX_MEMORY_RANGES);
  const ranges: MinidumpMemoryRange[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 4 + index * 16;
    ranges.push({
      start: hex(view.getBigUint64(offset, true), 8),
      size: view.getUint32(offset + 8, true),
      dataOffset: hex(view.getUint32(offset + 12, true)),
    });
  }
  return { ranges, total: declared, truncated: count < declared };
}

function parseMemory64List(stream: StreamBody) {
  const view = bytesView(stream.bytes);
  const declared = Number(view.getBigUint64(0, true));
  const available = Math.floor((stream.bytes.byteLength - 16) / 16);
  const count = Math.min(declared, available, MAX_MEMORY_RANGES);
  const ranges: MinidumpMemoryRange[] = [];
  let dataOffset = Number(view.getBigUint64(8, true));
  for (let index = 0; index < count; index += 1) {
    const offset = 16 + index * 16;
    const size = Number(view.getBigUint64(offset + 8, true));
    ranges.push({ start: hex(view.getBigUint64(offset, true), 8), size, dataOffset: hex(dataOffset) });
    dataOffset += size;
  }
  return { ranges, total: declared, truncated: count < declared };
}

function parseMemoryInfoSummary(stream: StreamBody): MinidumpMemoryMap | undefined {
  const view = bytesView(stream.bytes);
  if (stream.bytes.byteLength < 16) return undefined;
  const headerSize = view.getUint32(0, true);
  const entrySize = view.getUint32(4, true);
  const regions = Number(view.getBigUint64(8, true));
  if (headerSize < 16 || entrySize < 48) return undefined;
  const available = Math.floor((stream.bytes.byteLength - headerSize) / entrySize);
  const count = Math.min(regions, available);
  let committedBytes = 0;
  for (let index = 0; index < count; index += 1) {
    const offset = headerSize + index * entrySize;
    if (offset + 48 > stream.bytes.byteLength) break;
    if (view.getUint32(offset + 24, true) === 0x1000) committedBytes += Number(view.getBigUint64(offset + 16, true));
  }
  return { regions, committedBytes, truncated: stream.truncated || count < regions };
}

export async function parseMinidump(blob: Blob, signal: AbortSignal): Promise<MinidumpReport> {
  if (signal.aborted) throw abortError();
  const fileSize = blob.size;
  if (fileSize < HEADER_BYTES) throw invalidFile("Minidump is too small to contain a header.");
  if (fileSize > MAX_FILE_BYTES) {
    throw new ViewerError("resource-limit", `Crash dump is larger than the ${MAX_FILE_BYTES} byte limit.`);
  }

  const header = parseHeader(await readRange(blob, signal, 0, HEADER_BYTES), fileSize);
  const descriptors = readDirectory(await readRange(blob, signal, header.directoryRva, header.streamCount * DIRECTORY_ENTRY_BYTES), header.streamCount);
  const notices: string[] = [];
  const bodies = await loadStreams(blob, signal, descriptors, fileSize, notices);
  for (const [type, body] of bodies) {
    if (body.truncated) notices.push(`${describeStream(type)} stream is larger than ${MAX_STREAM_BYTES} bytes and was read from its leading bytes only.`);
  }

  const threadNames = bodies.has(STREAM_TYPE.threadNames)
    ? await parseThreadNames(bodies.get(STREAM_TYPE.threadNames)!, blob, signal, fileSize)
    : new Map<number, string>();
  const threadList = bodies.get(STREAM_TYPE.threadList);
  const parsedThreads = threadList ? parseThreads(threadList, threadNames) : { threads: [], threadCount: 0, truncated: false };
  const moduleList = bodies.get(STREAM_TYPE.moduleList);
  const parsedModules = moduleList
    ? await parseModules(moduleList, blob, signal, fileSize)
    : { modules: [], moduleCount: 0, truncated: false };

  const memoryList = bodies.get(STREAM_TYPE.memoryList);
  const memory64List = bodies.get(STREAM_TYPE.memory64List);
  const parsedMemory = memory64List ? parseMemory64List(memory64List) : memoryList ? parseMemoryList(memoryList) : undefined;

  const exceptionStream = bodies.get(STREAM_TYPE.exception);
  const systemInfoStream = bodies.get(STREAM_TYPE.systemInfo);
  const miscInfoStream = bodies.get(STREAM_TYPE.miscInfo);
  const memoryInfoStream = bodies.get(STREAM_TYPE.memoryInfoList);

  if (parsedThreads.truncated) notices.push(`Thread list reports ${parsedThreads.threadCount} threads; ${parsedThreads.threads.length} were parsed.`);
  if (parsedModules.truncated) notices.push(`Module list reports ${parsedModules.moduleCount} modules; ${parsedModules.modules.length} were parsed.`);

  return {
    fileSize,
    version: hex(header.version & 0xffff),
    implementation: (header.version >>> 16) & 0xffff,
    timestamp: header.timestamp,
    flags: header.flags,
    streams: describeStreams(descriptors, fileSize),
    system: systemInfoStream ? await parseSystemInfo(systemInfoStream, fileSize, blob, signal) : undefined,
    process: miscInfoStream ? parseMiscInfo(miscInfoStream) : undefined,
    exception: exceptionStream ? parseException(exceptionStream) : undefined,
    threads: parsedThreads.threads,
    threadCount: parsedThreads.threadCount,
    threadsTruncated: parsedThreads.truncated,
    modules: parsedModules.modules,
    moduleCount: parsedModules.moduleCount,
    modulesTruncated: parsedModules.truncated,
    memoryRanges: parsedMemory?.ranges ?? [],
    memoryRangeCount: parsedMemory?.total ?? 0,
    memoryRangesTruncated: parsedMemory?.truncated ?? false,
    memoryMap: memoryInfoStream ? parseMemoryInfoSummary(memoryInfoStream) : undefined,
    notices,
  };
}
