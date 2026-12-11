import {
  selectMessages,
  ViewerError,
  type Locale,
  type ViewerOpenProgress,
  abortError,
} from "@anyfile/viewer-protocol";

import { detectEndianness, parseGgufStream } from "./gguf";
import { MAX_SAFETENSORS_HEADER_BYTES, parseSafetensorsStream, readSafetensorsHeaderLength, type ByteRangeReader } from "./safetensors";
import type { ModelDocument } from "./types";

function parseCopy(locale: Locale) {
  return selectMessages(locale, {
    en: {
      safetensorsTooShort: "Safetensors file is too short.",
      safetensorsInvalidLength: "Invalid safetensors header length or truncated file.",
      safetensorsHeaderLimit: "Safetensors header exceeds the 100 MiB browser limit.",
      ggufTooShort: "GGUF file is too short.",
      ggufInvalid: "Not a valid GGUF file.",
    },
    "zh-CN": {
      safetensorsTooShort: "Safetensors 文件过短。",
      safetensorsInvalidLength: "Safetensors 头部长度无效或文件被截断。",
      safetensorsHeaderLimit: "Safetensors 头部超过 100 MiB 浏览器安全上限。",
      ggufTooShort: "GGUF 文件过短。",
      ggufInvalid: "不是有效的 GGUF 文件。",
    },
  });
}

/** Size plus bounded range reads; the parsers stream headers in chunks and never read tensor data. */
export type ModelRangeSource = {
  readonly size: number;
  readonly readRange: ByteRangeReader;
};

async function readRangeChecked(source: ModelRangeSource, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw abortError();
  const bytes = await source.readRange(offset, length, signal);
  if (signal.aborted) throw abortError();
  return bytes;
}

async function readSafetensors(source: ModelRangeSource, signal: AbortSignal, locale: Locale): Promise<ModelDocument> {
  const copy = parseCopy(locale);
  const head = await readRangeChecked(source, 0, Math.min(8, source.size), signal);
  if (head.length < 8) throw new ViewerError("invalid-file", copy.safetensorsTooShort);
  const headerLength = readSafetensorsHeaderLength(new DataView(head.buffer, head.byteOffset, 8));
  if (headerLength <= 0 || headerLength > source.size - 8) {
    throw new ViewerError("invalid-file", copy.safetensorsInvalidLength);
  }
  if (headerLength > MAX_SAFETENSORS_HEADER_BYTES) {
    throw new ViewerError("resource-limit", copy.safetensorsHeaderLimit);
  }
  return parseSafetensorsStream(source.size, headerLength, source.readRange, signal, locale);
}

async function readGguf(source: ModelRangeSource, endianness: "little" | "big", signal: AbortSignal, locale: Locale): Promise<ModelDocument> {
  const copy = parseCopy(locale);
  if (source.size < 24) throw new ViewerError("invalid-file", copy.ggufTooShort);
  return parseGgufStream(source.readRange, endianness === "little", source.size, signal, locale);
}

export async function readModel(
  file: File,
  signal: AbortSignal,
  reportProgress: (progress: ViewerOpenProgress) => void,
  locale: Locale = "en",
): Promise<ModelDocument> {
  reportProgress({ stage: "reading", loaded: 0, total: file.size });
  return parseModel(
    {
      size: file.size,
      readRange: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    },
    signal,
    locale,
  );
}

export async function parseModel(source: ModelRangeSource, signal: AbortSignal, locale: Locale = "en"): Promise<ModelDocument> {
  const head = await readRangeChecked(source, 0, Math.min(4, source.size), signal);
  const endianness = head.length >= 4 ? detectEndianness(new DataView(head.buffer, head.byteOffset, 4)) : undefined;
  const document = endianness
    ? await readGguf(source, endianness, signal, locale)
    : await readSafetensors(source, signal, locale);
  if (signal.aborted) throw abortError();
  return document;
}
