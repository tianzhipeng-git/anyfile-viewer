import { abortError, readBlob } from "@anyfile/viewer-protocol";

export const WINDOW_BYTES = 256 * 1024;
export const WINDOW_LEAD_BYTES = 64 * 1024;
export const WINDOW_MARGIN_BEFORE = 16 * 1024;
export const WINDOW_MARGIN_AFTER = 64 * 1024;
export const MAX_DISPLAY_LINE_BYTES = 4096;
export const MAX_INSPECT_LINE_BYTES = 64 * 1024;

const MIN_AVG_ROW_BYTES = 16;

export interface WindowRow {
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly sliceStart: number;
  readonly sliceEnd: number;
  readonly lineNumber?: number;
  readonly truncated: boolean;
}

export interface LogWindow {
  readonly fileSize: number;
  readonly startByte: number;
  readonly endByte: number;
  readonly bytes: Uint8Array;
  readonly rows: readonly WindowRow[];
  readonly avgBytesPerRow: number;
}

export function alignUtf8Start(bytes: Uint8Array, offset: number): number {
  let pos = Math.max(0, Math.min(offset, bytes.byteLength));
  let skipped = 0;
  while (pos < bytes.byteLength && skipped < 3 && (bytes[pos] & 0xc0) === 0x80) {
    pos += 1;
    skipped += 1;
  }
  return pos;
}

function utf8SequenceLength(leadByte: number): number {
  if ((leadByte & 0x80) === 0x00) return 1;
  if ((leadByte & 0xe0) === 0xc0) return 2;
  if ((leadByte & 0xf0) === 0xe0) return 3;
  if ((leadByte & 0xf8) === 0xf0) return 4;
  return 1;
}

export function alignUtf8End(bytes: Uint8Array, end: number): number {
  const clamped = Math.max(0, Math.min(end, bytes.byteLength));
  if (clamped === 0) return 0;
  let lead = clamped - 1;
  let steps = 0;
  while (lead > 0 && steps < 3 && (bytes[lead] & 0xc0) === 0x80) {
    lead -= 1;
    steps += 1;
  }
  const expected = utf8SequenceLength(bytes[lead]);
  return expected > clamped - lead ? lead : clamped;
}

export function computeWindowRange(
  anchorByte: number,
  fileSize: number,
  alignEnd = false,
): readonly [number, number] {
  if (fileSize <= 0) return [0, 0];
  if (fileSize <= WINDOW_BYTES) return [0, fileSize];
  if (alignEnd) return [Math.max(0, fileSize - WINDOW_BYTES), fileSize];
  const clamped = Math.max(0, Math.min(anchorByte, fileSize));
  let start = Math.max(0, clamped - WINDOW_LEAD_BYTES);
  const end = Math.min(fileSize, start + WINDOW_BYTES);
  if (end - start < WINDOW_BYTES) {
    start = Math.max(0, end - WINDOW_BYTES);
  }
  return [start, end];
}

export function isByteCoveredByWindow(
  win: LogWindow,
  anchorByte: number,
  alignEnd = false,
): boolean {
  if (alignEnd) return win.endByte >= win.fileSize;
  const clamped = Math.max(0, Math.min(anchorByte, win.fileSize));
  const coveredStart = win.startByte === 0 || clamped >= win.startByte + WINDOW_MARGIN_BEFORE;
  const coveredEnd = win.endByte >= win.fileSize || clamped <= win.endByte - WINDOW_MARGIN_AFTER;
  return coveredStart && coveredEnd;
}

export function parseLogWindow(
  bytes: Uint8Array,
  startByte: number,
  fileSize: number,
): LogWindow {
  const endByte = startByte + bytes.byteLength;
  if (bytes.byteLength === 0) {
    return { fileSize, startByte, endByte, bytes, rows: [], avgBytesPerRow: 96 };
  }

  let contentStart = startByte > 0 ? alignUtf8Start(bytes, 0) : 0;
  let contentEnd = endByte < fileSize ? alignUtf8End(bytes, bytes.byteLength) : bytes.byteLength;

  if (startByte > 0) {
    const scanLimit = Math.min(contentEnd, contentStart + MAX_DISPLAY_LINE_BYTES);
    let nl = -1;
    for (let i = contentStart; i < scanLimit; i += 1) {
      if (bytes[i] === 0x0a) {
        nl = i;
        break;
      }
    }
    if (nl !== -1 && nl + 1 < contentEnd) {
      contentStart = nl + 1;
    }
  }

  if (endByte < fileSize && contentEnd > contentStart) {
    let lastNl = -1;
    for (let i = contentEnd - 1; i >= contentStart; i -= 1) {
      if (bytes[i] === 0x0a) {
        lastNl = i;
        break;
      }
    }
    if (lastNl !== -1 && lastNl >= contentStart) {
      contentEnd = lastNl + 1;
    }
  }

  const rows: WindowRow[] = [];
  const trackLineNumbers = startByte === 0;
  let lineNumber = 1;
  let pos = contentStart;

  while (pos < contentEnd) {
    let lineEnd = contentEnd;
    let nextPos = contentEnd;
    for (let i = pos; i < contentEnd; i += 1) {
      const byte = bytes[i];
      if (byte === 0x0a) {
        lineEnd = i;
        nextPos = i + 1;
        break;
      }
      if (byte === 0x0d) {
        lineEnd = i;
        nextPos = i + 1 < contentEnd && bytes[i + 1] === 0x0a ? i + 2 : i + 1;
        break;
      }
    }

    const fullLen = lineEnd - pos;
    const truncated = fullLen > MAX_DISPLAY_LINE_BYTES;
    const displayEnd = truncated
      ? Math.max(pos + 1, alignUtf8End(bytes, pos + MAX_DISPLAY_LINE_BYTES))
      : lineEnd;

    rows.push({
      byteOffset: startByte + pos,
      byteLength: fullLen,
      sliceStart: pos,
      sliceEnd: displayEnd,
      ...(trackLineNumbers ? { lineNumber } : {}),
      truncated,
    });
    lineNumber += 1;
    pos = nextPos;
  }

  const spanBytes = Math.max(contentEnd - contentStart, 1);
  const rawAvg = rows.length > 0 ? spanBytes / rows.length : 96;
  const avgBytesPerRow = Math.max(MIN_AVG_ROW_BYTES, Math.min(MAX_DISPLAY_LINE_BYTES, rawAvg));

  return { fileSize, startByte, endByte, bytes, rows, avgBytesPerRow };
}

export async function readLogWindow(
  file: Blob,
  anchorByte: number,
  alignEnd: boolean,
  signal: AbortSignal,
): Promise<LogWindow> {
  if (signal.aborted) throw abortError();
  const [startByte, endByte] = computeWindowRange(anchorByte, file.size, alignEnd);
  const bytes = await readBlob(file.slice(startByte, endByte), signal);
  if (signal.aborted) throw abortError();
  return parseLogWindow(bytes, startByte, file.size);
}

export function decodeWindowRow(
  win: LogWindow,
  row: WindowRow,
  decoder: TextDecoder,
): string {
  if (row.sliceEnd <= row.sliceStart) return "";
  return decoder.decode(win.bytes.subarray(row.sliceStart, row.sliceEnd));
}

export function findRowIndexForByte(rows: readonly WindowRow[], byteOffset: number): number {
  if (rows.length === 0) return 0;
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (rows[mid].byteOffset <= byteOffset) low = mid;
    else high = mid - 1;
  }
  return low;
}

export async function readLineAtOffset(
  file: Blob,
  byteOffset: number,
  byteLength: number,
  decoder: TextDecoder,
  signal: AbortSignal,
): Promise<{ text: string; truncated: boolean }> {
  if (signal.aborted) throw abortError();
  const safeOffset = Math.max(0, Math.min(byteOffset, file.size));
  const cappedLength = Math.min(byteLength, MAX_INSPECT_LINE_BYTES, file.size - safeOffset);
  if (cappedLength <= 0) return { text: "", truncated: false };
  const bytes = await readBlob(file.slice(safeOffset, safeOffset + cappedLength), signal);
  if (signal.aborted) throw abortError();
  const alignedEnd = cappedLength < byteLength ? alignUtf8End(bytes, bytes.byteLength) : bytes.byteLength;
  return {
    text: decoder.decode(bytes.subarray(0, alignedEnd)),
    truncated: byteLength > MAX_INSPECT_LINE_BYTES,
  };
}
