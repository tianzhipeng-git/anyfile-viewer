export const MAX_FILE_BYTES = 256 * 1024 * 1024;
export const ACE_FULL_LOAD_MAX_BYTES = 4 * 1024 * 1024;
export const WINDOW_BYTES = 256 * 1024;
export const WINDOW_LEAD_BYTES = 64 * 1024;
export const WINDOW_MARGIN_BEFORE = 16 * 1024;
export const WINDOW_MARGIN_AFTER = 64 * 1024;
export const MAX_ROW_BYTES = 2048;

const MIN_AVG_ROW_BYTES = 16;

export interface TextWindowRow {
  /** Absolute byte offset in the file where this row's bytes begin. */
  readonly byteOffset: number;
  /** Inclusive start offset within `window.bytes`. */
  readonly sliceStart: number;
  /** Exclusive end offset within `window.bytes` (excluding CR/LF). */
  readonly sliceEnd: number;
  /** Exact 1-based line number when known (window starts at byte 0). */
  readonly lineNumber?: number;
  /** True when this row is a wrapped continuation of a long physical line. */
  readonly isContinuation: boolean;
}

export interface TextWindow {
  readonly fileSize: number;
  readonly startByte: number;
  readonly endByte: number;
  readonly bytes: Uint8Array;
  readonly rows: readonly TextWindowRow[];
  readonly avgBytesPerRow: number;
}

/**
 * Advances `offset` past up to 3 UTF-8 continuation bytes (`10xxxxxx`)
 * so decoding starts on a valid character boundary.
 */
export function alignUtf8Start(bytes: Uint8Array, offset: number): number {
  let pos = Math.max(0, Math.min(offset, bytes.byteLength));
  let skipped = 0;
  while (pos < bytes.byteLength && skipped < 3 && (bytes[pos] & 0xc0) === 0x80) {
    pos += 1;
    skipped += 1;
  }
  return pos;
}

/**
 * Expected UTF-8 sequence length for a lead byte, or 1 for ASCII / invalid lead bytes.
 */
function utf8SequenceLength(leadByte: number): number {
  if ((leadByte & 0x80) === 0x00) return 1;
  if ((leadByte & 0xe0) === 0xc0) return 2;
  if ((leadByte & 0xf0) === 0xe0) return 3;
  if ((leadByte & 0xf8) === 0xf0) return 4;
  return 1;
}

/**
 * Trims an incomplete trailing UTF-8 multi-byte sequence ending at `end`
 * so decoding never emits spurious replacement characters at chunk edges.
 */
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
  if (expected > clamped - lead) {
    return lead;
  }
  return clamped;
}

/**
 * Computes a bounded `[start, end]` byte range of at most `WINDOW_BYTES` around `anchorByte`.
 */
export function computeWindowRange(
  anchorByte: number,
  fileSize: number,
  alignEnd = false,
): readonly [number, number] {
  if (fileSize <= 0) return [0, 0];
  if (fileSize <= WINDOW_BYTES) return [0, fileSize];
  if (alignEnd) {
    return [Math.max(0, fileSize - WINDOW_BYTES), fileSize];
  }
  const clamped = Math.max(0, Math.min(anchorByte, fileSize));
  let start = Math.max(0, clamped - WINDOW_LEAD_BYTES);
  const end = Math.min(fileSize, start + WINDOW_BYTES);
  if (end - start < WINDOW_BYTES) {
    start = Math.max(0, end - WINDOW_BYTES);
  }
  return [start, end];
}

/**
 * Returns true if `window` already covers `anchorByte` with sufficient margin
 * so local scrolling does not trigger redundant file reads.
 */
export function isByteCoveredByWindow(
  window: TextWindow,
  anchorByte: number,
  alignEnd = false,
): boolean {
  if (alignEnd) {
    return window.endByte >= window.fileSize;
  }
  const clamped = Math.max(0, Math.min(anchorByte, window.fileSize));
  const coveredStart = window.startByte === 0 || clamped >= window.startByte + WINDOW_MARGIN_BEFORE;
  const coveredEnd = window.endByte >= window.fileSize || clamped <= window.endByte - WINDOW_MARGIN_AFTER;
  return coveredStart && coveredEnd;
}

/**
 * Indexes a raw UTF-8 byte window into display rows without decoding the full buffer.
 * Physical lines longer than `MAX_ROW_BYTES` are split on UTF-8 boundaries into
 * continuation rows so minified single-line files never stall browser layout.
 */
export function parseTextWindow(
  bytes: Uint8Array,
  startByte: number,
  fileSize: number,
): TextWindow {
  const endByte = startByte + bytes.byteLength;
  if (bytes.byteLength === 0) {
    return {
      fileSize,
      startByte,
      endByte,
      bytes,
      rows: [],
      avgBytesPerRow: 80,
    };
  }

  let contentStart = startByte > 0 ? alignUtf8Start(bytes, 0) : 0;
  let contentEnd = endByte < fileSize ? alignUtf8End(bytes, bytes.byteLength) : bytes.byteLength;

  // When starting mid-file, align to the next newline within MAX_ROW_BYTES if one exists
  // so the first rendered row begins cleanly at a line start.
  if (startByte > 0) {
    const scanLimit = Math.min(contentEnd, contentStart + MAX_ROW_BYTES);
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

  // When ending mid-file, drop an incomplete trailing line fragment if there is a prior newline.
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

  const rows: TextWindowRow[] = [];
  const trackLineNumbers = startByte === 0;
  let lineNumber = 1;
  let pos = contentStart;

  const pushPhysicalLine = (lineStart: number, lineEnd: number, currentLineNumber: number | undefined) => {
    if (lineEnd - lineStart <= MAX_ROW_BYTES) {
      rows.push({
        byteOffset: startByte + lineStart,
        sliceStart: lineStart,
        sliceEnd: lineEnd,
        ...(currentLineNumber !== undefined ? { lineNumber: currentLineNumber } : {}),
        isContinuation: false,
      });
      return;
    }

    let segStart = lineStart;
    let first = true;
    while (segStart < lineEnd) {
      const rawEnd = Math.min(lineEnd, segStart + MAX_ROW_BYTES);
      let segEnd = rawEnd < lineEnd ? alignUtf8End(bytes, rawEnd) : lineEnd;
      if (segEnd <= segStart) {
        segEnd = rawEnd;
      }
      rows.push({
        byteOffset: startByte + segStart,
        sliceStart: segStart,
        sliceEnd: segEnd,
        ...(first && currentLineNumber !== undefined ? { lineNumber: currentLineNumber } : {}),
        isContinuation: !first,
      });
      segStart = segEnd;
      first = false;
    }
  };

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

    pushPhysicalLine(pos, lineEnd, trackLineNumbers ? lineNumber : undefined);
    lineNumber += 1;
    pos = nextPos;
  }

  const spanBytes = Math.max(contentEnd - contentStart, 1);
  const rawAvg = rows.length > 0 ? spanBytes / rows.length : 80;
  const avgBytesPerRow = Math.max(MIN_AVG_ROW_BYTES, Math.min(MAX_ROW_BYTES, rawAvg));

  return {
    fileSize,
    startByte,
    endByte,
    bytes,
    rows,
    avgBytesPerRow,
  };
}

/**
 * Decodes a single row from a `TextWindow` on demand.
 */
export function decodeWindowRow(
  window: TextWindow,
  row: TextWindowRow,
  decoder = new TextDecoder(),
): string {
  if (row.sliceEnd <= row.sliceStart) return "";
  return decoder.decode(window.bytes.subarray(row.sliceStart, row.sliceEnd));
}

/**
 * Binary-searches `rows` for the last row starting at or before `byteOffset`.
 */
export function findRowIndexForByte(rows: readonly TextWindowRow[], byteOffset: number): number {
  if (rows.length === 0) return 0;
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (rows[mid].byteOffset <= byteOffset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

/**
 * Computes the absolute byte offset of the row immediately following `rowIndex`
 * in `window`, accounting for LF, CRLF, CR, and wrapped continuation rows.
 */
export function nextByteAfterRow(window: TextWindow, rowIndex: number): number {
  if (rowIndex + 1 < window.rows.length) {
    return window.rows[rowIndex + 1].byteOffset;
  }
  const row = window.rows[rowIndex];
  const end = row.sliceEnd;
  let terminatorLen = 0;
  if (end < window.bytes.byteLength) {
    const byte = window.bytes[end];
    if (byte === 0x0d) {
      terminatorLen = end + 1 < window.bytes.byteLength && window.bytes[end + 1] === 0x0a ? 2 : 1;
    } else if (byte === 0x0a) {
      terminatorLen = 1;
    }
  }
  return Math.min(window.fileSize, window.startByte + end + terminatorLen);
}
