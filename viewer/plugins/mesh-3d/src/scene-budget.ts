import { Unzlib } from "fflate";
import { fbxVersion, isDae } from "./scene-header";
import { forEachChunk, readSlice, sourceByteLength, type StreamSource } from "./typed-buffers";

const scalarLimit = 12_000_000;
const nodeLimit = 100_000;

export async function checkSceneInput(source: StreamSource, format: "fbx" | "dae"): Promise<void> {
  const totalSize = sourceByteLength(source);
  if (totalSize > 128 * 1024 * 1024) throw new RangeError("Scene input budget");
  const headBytes = await readSlice(source, 0, Math.min(65536, totalSize));
  const header = new TextDecoder().decode(headBytes);

  if (format === "fbx" && header.startsWith("Kaydara FBX Binary")) {
    if (fbxVersion(headBytes.subarray(0, 32)) < 6400) throw new Error("Unsupported binary FBX");
    const full = source instanceof Uint8Array ? source
      : source instanceof ArrayBuffer ? new Uint8Array(source)
        : new Uint8Array(await source.arrayBuffer());
    checkBinary(full);
    return;
  }

  if (format === "fbx" ? fbxVersion(headBytes) < 7000 : !isDae(header)) {
    throw new Error("Invalid scene header");
  }

  // Stream text in chunks to check DOCTYPE/ENTITY, array declarations, scalar count, and node count
  // without materializing a single 128 MiB UTF-16 string.
  const decoder = new TextDecoder("utf-8");
  const declRe = format === "fbx"
    ? /\*(\d+)\s*\{/g
    : /<(?:float_array|int_array|Name_array)\b[^>]*\bcount\s*=\s*["'](\d+)["']/g;
  const tagRe = format === "fbx" ? /\{/g : /<\w/g;
  const numRe = /[-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?/g;

  let declarations = 0;
  let scalars = 0;
  let nodes = 0;
  let tail = "";

  const scanSegment = (text: string, final: boolean) => {
    const combined = tail + text;
    // Keep up to 256 trailing chars across chunk boundaries for multi-char tags/declarations/numbers.
    let split = combined.length;
    if (!final && combined.length > 256) {
      split = combined.length - 256;
      // Advance split to a safe whitespace boundary if possible so we don't split a number or tag in half.
      while (split > 0 && combined.charCodeAt(split) > 32 && combined[split] !== "<" && combined[split] !== "{") {
        split--;
      }
      if (split === 0) split = combined.length - 256;
    }
    const window = combined.slice(0, split);
    tail = combined.slice(split);

    if (format === "dae" && /<!DOCTYPE|<!ENTITY/i.test(window)) {
      throw new Error("Unsupported XML declarations");
    }

    declRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = declRe.exec(window))) {
      declarations += Number(m[1]);
      if (declarations > scalarLimit) throw new RangeError("Scene array budget");
    }

    numRe.lastIndex = 0;
    while (numRe.exec(window)) {
      if (++scalars > scalarLimit) throw new RangeError("Scene scalar budget");
    }

    tagRe.lastIndex = 0;
    while (tagRe.exec(window)) {
      if (++nodes > nodeLimit) throw new RangeError("Scene node budget");
    }
  };

  await forEachChunk(source, (chunk) => {
    scanSegment(decoder.decode(chunk, { stream: true }), false);
  });
  scanSegment(decoder.decode(), true);
}

function checkBinary(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wide = view.getUint32(23, true) >= 7500, headerSize = wide ? 25 : 13;
  const integer = (offset: number) => wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true);
  let nodes = 0, scalars = 0, expanded = 0;
  const node = (offset: number, parentEnd: number, depth: number): number => {
    if (++nodes > nodeLimit || depth > 64) throw new RangeError("FBX hierarchy budget");
    if (offset + headerSize > parentEnd) throw new Error("Truncated FBX node");
    const end = integer(offset), count = integer(offset + (wide ? 8 : 4)), length = integer(offset + (wide ? 16 : 8));
    if (!end) return offset + headerSize;
    if (![end, count, length].every(Number.isSafeInteger) || end > parentEnd || end <= offset + headerSize) throw new Error("Invalid FBX node range");
    let cursor = offset + headerSize + bytes[offset + headerSize - 1];
    const propertiesEnd = cursor + length;
    if (propertiesEnd > end) throw new Error("Invalid FBX property range");
    scalars += count;
    if (scalars > scalarLimit) throw new RangeError("FBX property budget");
    for (let i = 0; i < count; i++) {
      if (cursor >= propertiesEnd) throw new Error("Truncated FBX property");
      const type = String.fromCharCode(bytes[cursor++]);
      const fixed: Record<string, number> = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 };
      if (fixed[type]) cursor += fixed[type];
      else if (type === "S" || type === "R") { if (cursor + 4 > propertiesEnd) throw new Error("Truncated FBX string"); const size = view.getUint32(cursor, true); cursor += 4 + size; }
      else if ("bcdfil".includes(type)) {
        if (cursor + 12 > propertiesEnd) throw new Error("Truncated FBX array");
        const count = view.getUint32(cursor, true), encoding = view.getUint32(cursor + 4, true), length = view.getUint32(cursor + 8, true);
        const size = count * ({ b: 1, c: 1, d: 8, f: 4, i: 4, l: 8 }[type]!);
        scalars += count; expanded += size;
        if (scalars > scalarLimit || expanded > 128 * 1024 * 1024) throw new RangeError("FBX decoded array budget");
        cursor += 12;
        if (cursor + length > propertiesEnd || encoding > 1 || (!encoding && length !== size)) throw new Error("Invalid FBX array");
        if (encoding) {
          let decoded = 0;
          const inflate = new Unzlib(chunk => { decoded += chunk.length; if (decoded > size) throw new RangeError("FBX compressed array overflow"); });
          for (let start = 0; start < length; start += 1024) inflate.push(bytes.subarray(cursor + start, cursor + Math.min(start + 1024, length)), start + 1024 >= length);
          if (decoded !== size) throw new Error("Invalid FBX decoded array length");
        }
        cursor += length;
      } else throw new Error("Unknown FBX property");
      if (cursor > propertiesEnd) throw new Error("Truncated FBX property");
    }
    if (cursor !== propertiesEnd) throw new Error("Invalid FBX property length");
    while (cursor < end) cursor = node(cursor, end, depth + 1);
    if (cursor !== end) throw new Error("Invalid FBX children");
    return end;
  };
  let offset = 27;
  while (offset + headerSize <= bytes.length && integer(offset)) offset = node(offset, bytes.length, 0);
}
