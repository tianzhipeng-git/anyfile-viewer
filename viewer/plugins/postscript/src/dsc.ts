/**
 * Pure PostScript DSC (Document Structuring Conventions) parsing shared by the
 * Web viewer and the Agent `./extract` path. Reads only the comment region and
 * literal `show`-operand strings; it never interprets the PostScript program.
 */

/** Maximum bytes scanned from the header comment region. */
export const HEADER_SCAN_BYTES = 64 * 1024;
/** Maximum bytes scanned for the trailer comment region. */
export const TRAILER_SCAN_BYTES = 16 * 1024;

const DOS_EPS_MAGIC = [0xc5, 0xd0, 0xd3, 0xc6] as const;

export interface DscInfo {
  /** "EPS" for DOS EPS binary, otherwise "PostScript". */
  readonly container: "PostScript" | "EPS";
  readonly header: string;
  readonly dsc: Readonly<Record<string, string>>;
  readonly pageCount?: number;
  /** Bounding box in PostScript points as `[llx, lly, urx, ury]`. */
  readonly boundingBox?: readonly [number, number, number, number];
  readonly width?: number;
  readonly height?: number;
}

const latin1 = new TextDecoder("latin1");

export function isDosEps(bytes: Uint8Array): boolean {
  return DOS_EPS_MAGIC.every((value, index) => bytes[index] === value);
}

/** Parses the bounding box value like `0 -1 820 810` (optionally `(atend)`). */
function parseBoundingBox(value: string | undefined): readonly [number, number, number, number] | undefined {
  if (!value) return undefined;
  const parts = value.trim().split(/\s+/).slice(0, 4).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return undefined;
  return [parts[0], parts[1], parts[2], parts[3]];
}

interface DosEpsHeader {
  readonly psStart: number;
  readonly psLength: number;
  readonly width?: number;
  readonly height?: number;
}

/** Reads the DOS EPS binary header (little-endian) including the optional metafile box. */
function parseDosEpsHeader(bytes: Uint8Array): DosEpsHeader | undefined {
  if (bytes.byteLength < 12 || !isDosEps(bytes)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const psStart = view.getUint32(4, true);
  const psLength = view.getUint32(8, true);
  const header: { psStart: number; psLength: number; width?: number; height?: number } = { psStart, psLength };
  // Bytes 12..20 hold the metafile offset/length; the 16-bit point box is at 20..28.
  if (bytes.byteLength >= 28) {
    const llx = view.getInt16(20, true);
    const lly = view.getInt16(22, true);
    const urx = view.getInt16(24, true);
    const ury = view.getInt16(26, true);
    if (urx > llx && ury > lly) {
      header.width = urx - llx;
      header.height = ury - lly;
    }
  }
  return header;
}

/**
 * Parses DSC comment fields from the PostScript comment region of `text`.
 * Repeated keys keep the first non-empty value; `%%Page:` entries increment pages.
 */
function parseDscComments(text: string): { dsc: Record<string, string>; pageCount?: number } {
  const dsc: Record<string, string> = {};
  let explicitTotal: number | undefined;
  let pageMarkers = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.startsWith("%%Pages:")) {
      const value = rawLine.slice(8).trim();
      const n = Number(value.split(/\s+/)[0]);
      if (Number.isInteger(n) && n >= 0) explicitTotal = n;
      continue;
    }
    if (rawLine.startsWith("%%Page:")) {
      pageMarkers += 1;
      continue;
    }
    if (!rawLine.startsWith("%%")) continue;
    const match = /^%%([A-Za-z][A-Za-z0-9-]*):\s?(.*)$/.exec(rawLine);
    if (!match) continue;
    const key = match[1];
    const value = match[2].trim();
    if (key in dsc || value.length === 0) continue;
    dsc[key] = value;
  }
  const pageCount = explicitTotal ?? (pageMarkers > 0 ? pageMarkers : undefined);
  return { dsc, pageCount };
}

export function buildDscInfo(headerBytes: Uint8Array, trailerBytes: Uint8Array): DscInfo {
  const container: DscInfo["container"] = isDosEps(headerBytes) ? "EPS" : "PostScript";
  const headerText = latin1.decode(headerBytes);
  const { dsc, pageCount } = parseDscComments(headerText + "\n" + latin1.decode(trailerBytes));

  const boundingBox = parseBoundingBox(dsc.BoundingBox);
  let width: number | undefined;
  let height: number | undefined;
  if (boundingBox) {
    width = boundingBox[2] - boundingBox[0];
    height = boundingBox[3] - boundingBox[1];
  } else if (container === "EPS") {
    const dosHeader = parseDosEpsHeader(headerBytes);
    if (dosHeader?.width !== undefined && dosHeader.height !== undefined) {
      width = dosHeader.width;
      height = dosHeader.height;
    }
  }

  const header = /^%!PS-[^\r\n]*/.exec(headerText)?.[0] ?? "";
  return {
    container,
    header,
    dsc,
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(boundingBox ? { boundingBox } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

/**
 * Best-effort harvest of literal strings shown by `show` / `ashow` / `widthshow`
 * and `xyshow` operators. Handles PostScript string literals `(...)` with escaped
 * parentheses and octal escapes. Returns one entry per shown string, in order.
 */
export function extractShownStrings(source: string): string[] {
  const out: string[] = [];
  const showOps = new Set(["show", "ashow", "widthshow", "awidthshow", "xyshow", "yshow", "glyphshow", "kshow"]);
  let i = 0;
  const n = source.length;
  const tokens: (string | { str: string })[] = [];
  while (i < n) {
    const ch = source[i];
    if (ch === "(") {
      let depth = 1;
      let s = "";
      i += 1;
      while (i < n && depth > 0) {
        const c = source[i];
        if (c === "\\") {
          const next = source[i + 1];
          if (next >= "0" && next <= "7") {
            let oct = "";
            let k = i + 1;
            while (k < n && oct.length < 3 && source[k] >= "0" && source[k] <= "7") {
              oct += source[k];
              k += 1;
            }
            s += String.fromCharCode(parseInt(oct, 8));
            i = k;
            continue;
          }
          const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
          s += map[next] ?? next;
          i += 2;
          continue;
        }
        if (c === "(") depth += 1;
        else if (c === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        s += c;
        i += 1;
      }
      tokens.push({ str: s });
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      let word = "";
      while (i < n && /[A-Za-z0-9]/.test(source[i])) {
        word += source[i];
        i += 1;
      }
      tokens.push(word);
      continue;
    }
    i += 1;
  }

  for (let t = 0; t < tokens.length - 1; t += 1) {
    const token = tokens[t];
    if (typeof token === "string") continue;
    const next = tokens[t + 1];
    if (typeof next === "string" && showOps.has(next)) out.push(token.str);
  }
  return out;
}
