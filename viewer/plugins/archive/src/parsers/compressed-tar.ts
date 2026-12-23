import { ViewerError } from "@anyfile/viewer-protocol";

import { formatBytes, readUint64, view } from "../binary";
import type { RangeReader } from "../range-reader";
import type { ArchiveMetadata, IdentifiedFormat } from "../types";
import { createBzip2Stream } from "./bzip2-stream";
import { SequentialReader } from "./sequential-reader";
import { parseTar } from "./tar";
import { parseWrapper } from "./wrappers";
import { createXzStream } from "./xz-stream";
import { createZstdStream } from "./zstd-stream";

export type CompressedTarCodec = "gzip" | "bzip2" | "xz" | "zstd";

const MAX_DECOMPRESSED_BYTES = 512 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 1_000;
const DECLARED_SIZE_TOLERANCE = 1024 * 1024;
const MAX_ZSTD_WINDOW_BYTES = 128 * 1024 * 1024;

const CODEC_LABELS: Readonly<Record<CompressedTarCodec, { readonly format: string; readonly name: string }>> = {
  gzip: { format: "gzip + TAR", name: "gzip" },
  bzip2: { format: "bzip2 + TAR", name: "bzip2" },
  xz: { format: "XZ + TAR", name: "XZ" },
  zstd: { format: "Zstandard + TAR", name: "Zstandard" },
};

export function isCompressedTarFormat(
  format: IdentifiedFormat,
): format is IdentifiedFormat & { readonly id: CompressedTarCodec } {
  return format.compoundTar && (
    format.id === "gzip" || format.id === "bzip2" || format.id === "xz" || format.id === "zstd"
  );
}

async function checkZstdWindowLimit(file: File, signal: AbortSignal): Promise<{ contentSize?: number }> {
  if (file.size < 6) return {};
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  const prefix = new Uint8Array(await file.slice(0, Math.min(18, file.size)).arrayBuffer());
  if (prefix.length < 6 || view(prefix).getUint32(0, true) !== 0xfd2fb528) return {};
  const descriptor = prefix[4];
  const singleSegment = Boolean(descriptor & 0x20);
  const dictSize = [0, 1, 2, 4][descriptor & 3];
  const contentFlag = descriptor >>> 6;
  const contentLen = contentFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][contentFlag];
  const needed = 5 + (singleSegment ? 0 : 1) + dictSize + contentLen;
  if (prefix.length < needed) return {};
  let cursor = 5;
  let windowSize: number | undefined;
  if (!singleSegment) {
    const byte = prefix[cursor++];
    const base = 2 ** (10 + (byte >>> 3));
    windowSize = base + (base / 8) * (byte & 7);
  }
  cursor += dictSize;
  let contentSize: number | undefined;
  if (contentLen > 0) {
    const dv = view(prefix);
    contentSize = contentLen === 1 ? dv.getUint8(cursor)
      : contentLen === 2 ? dv.getUint16(cursor, true) + 256
      : contentLen === 4 ? dv.getUint32(cursor, true)
      : readUint64(dv, cursor);
  }
  const effectiveWindow = windowSize ?? contentSize ?? 0;
  if (effectiveWindow > MAX_ZSTD_WINDOW_BYTES) {
    throw new ViewerError("resource-limit", "Zstandard 帧窗口大小超过 128 MiB 安全上限。");
  }
  return { contentSize };
}

export async function createCompressedTarStream(
  file: File,
  codec: CompressedTarCodec,
  maximumBytes: number,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  if (codec === "gzip") {
    if (typeof DecompressionStream === "undefined") {
      throw new ViewerError("unsupported-environment", "当前浏览器不支持 gzip 流式解压。");
    }
    return file.stream().pipeThrough(new DecompressionStream("gzip"));
  }
  if (codec === "bzip2") return createBzip2Stream(file, maximumBytes, signal);
  if (codec === "xz") return createXzStream(file, maximumBytes, signal);
  await checkZstdWindowLimit(file, signal);
  return createZstdStream(file, maximumBytes, signal);
}

function assertDeclaredSizeWithinLimits(declaredSize: number, fileSize: number): void {
  if (declaredSize > MAX_DECOMPRESSED_BYTES) {
    throw new ViewerError("resource-limit", "压缩 TAR 解压后大小超过 512 MiB 安全上限。");
  }
  if (declaredSize > Math.max(1024 * 1024, fileSize * MAX_COMPRESSION_RATIO)) {
    throw new ViewerError("resource-limit", "压缩 TAR 的压缩比超过 1000:1 安全上限。");
  }
}

export async function parseCompressedTar(
  file: File,
  rangeReader: RangeReader,
  format: IdentifiedFormat & { readonly id: CompressedTarCodec },
  signal: AbortSignal,
): Promise<ArchiveMetadata> {
  const wrapper = await parseWrapper(rangeReader, format);
  const ratioCap = Math.max(1024 * 1024, file.size * MAX_COMPRESSION_RATIO);
  let maximumBytes = Math.min(MAX_DECOMPRESSED_BYTES, ratioCap);
  let gzipDeclaredSize: number | undefined;

  if (format.id === "gzip") {
    const trailer = view(await rangeReader.read(file.size - 4, 4, "trailer"));
    gzipDeclaredSize = trailer.getUint32(0, true);
    assertDeclaredSizeWithinLimits(gzipDeclaredSize, file.size);
    maximumBytes = Math.min(maximumBytes, gzipDeclaredSize + DECLARED_SIZE_TOLERANCE);
  } else if (format.id === "zstd") {
    const { contentSize } = await checkZstdWindowLimit(file, signal);
    if (contentSize !== undefined) {
      assertDeclaredSizeWithinLimits(contentSize, file.size);
      maximumBytes = Math.min(maximumBytes, contentSize + DECLARED_SIZE_TOLERANCE);
    }
  } else if (format.id === "xz") {
    const sizeField = wrapper.fields.find((field) => field.label === "原始总大小");
    const parsed = sizeField ? Number(sizeField.value.replace(/[^0-9]/g, "")) : NaN;
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      assertDeclaredSizeWithinLimits(parsed, file.size);
    }
  }

  const stream = await createCompressedTarStream(file, format.id, maximumBytes, signal);
  const sequential = new SequentialReader(stream.getReader(), signal, maximumBytes);
  try {
    const tar = await parseTar(sequential, format);
    const label = CODEC_LABELS[format.id];
    return {
      ...tar,
      format: label.format,
      detectedBy: `扩展名 ${format.extension}、${label.name} 标识与内部 TAR 头部`,
      fields: [
        ...wrapper.fields,
        ...tar.fields,
        ...(gzipDeclaredSize !== undefined
          ? [{ label: "声明解压大小", value: `${formatBytes(gzipDeclaredSize)} 字节（gzip ISIZE）` }]
          : []),
      ],
    };
  } finally {
    await sequential.close();
  }
}
