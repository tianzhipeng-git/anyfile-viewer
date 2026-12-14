export interface EncodingOption {
  /** `TextDecoder` label; empty string means auto-detect (UTF-8 with BOM sniff). */
  readonly value: string;
  readonly label: string;
}

/**
 * Text encodings offered in the viewer's encoding switcher. All labels are part
 * of the WHATWG Encoding Standard and supported by `TextDecoder` in modern
 * browsers and Node, so no extra decoding library is required.
 */
export const ENCODING_OPTIONS: readonly EncodingOption[] = [
  { value: "", label: "Auto / UTF-8" },
  { value: "gbk", label: "GBK / GB2312" },
  { value: "gb18030", label: "GB18030" },
  { value: "big5", label: "Big5" },
  { value: "shift_jis", label: "Shift_JIS" },
  { value: "euc-jp", label: "EUC-JP" },
  { value: "euc-kr", label: "EUC-KR" },
  { value: "windows-1252", label: "Windows-1252 / Latin-1" },
  { value: "utf-16le", label: "UTF-16 LE" },
  { value: "utf-16be", label: "UTF-16 BE" },
];

/**
 * Resolves an encoding selection to a `TextDecoder` label. An empty selection
 * sniffs the BOM; files without a BOM default to UTF-8.
 */
export function resolveEncodingLabel(selection: string, head?: Uint8Array): string {
  if (selection) return selection;
  if (head && head.length >= 2) {
    if (head[0] === 0xff && head[1] === 0xfe) return "utf-16le";
    if (head[0] === 0xfe && head[1] === 0xff) return "utf-16be";
    if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return "utf-8";
  }
  return "utf-8";
}

/**
 * Creates a non-fatal `TextDecoder` for the given encoding selection, or
 * `undefined` when the encoding is unavailable so callers can fall back to the
 * default UTF-8 decoder.
 */
export function createDecoder(selection: string, head?: Uint8Array): TextDecoder | undefined {
  const label = resolveEncodingLabel(selection, head);
  try {
    return new TextDecoder(label);
  } catch {
    return undefined;
  }
}
