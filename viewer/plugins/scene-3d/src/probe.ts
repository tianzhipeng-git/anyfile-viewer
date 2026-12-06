import {
  abortError,
  isViewerAbortError,
  readBlob,
  type ProbeViewerContext,
  type ViewerSupportLevel,
} from "@anyfile/viewer-protocol";

const PROBE_HEAD_BYTES = 4096;
const GZIP_PROBE_SLICE_BYTES = 64 * 1024;
const SPZ_HEADER_BYTES = 16;
const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
const SPLAT_STRIDE = 32;
const SPLAT_SAMPLE_COUNT = 64;

const CRATE_MAGIC = [0x50, 0x58, 0x52, 0x2d, 0x55, 0x53, 0x44, 0x43]; // "PXR-USDC"

export function isUsdCrateMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < CRATE_MAGIC.length) return false;
  for (let i = 0; i < CRATE_MAGIC.length; i += 1) {
    if (bytes[i] !== CRATE_MAGIC[i]) return false;
  }
  return true;
}

export function isUsdaHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 6) return false;
  let offset = 0;
  // Skip UTF-8 BOM if present
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) offset = 3;
  // Skip leading ASCII whitespace
  while (offset < bytes.byteLength && (bytes[offset] === 0x20 || bytes[offset] === 0x09 || bytes[offset] === 0x0a || bytes[offset] === 0x0d)) {
    offset += 1;
  }
  if (offset + 5 > bytes.byteLength) return false;
  // "#usda" followed by space, tab, or digit/version
  return (
    bytes[offset] === 0x23 && // #
    bytes[offset + 1] === 0x75 && // u
    bytes[offset + 2] === 0x73 && // s
    bytes[offset + 3] === 0x64 && // d
    bytes[offset + 4] === 0x61 && // a
    (offset + 5 === bytes.byteLength || bytes[offset + 5] === 0x20 || bytes[offset + 5] === 0x09 || bytes[offset + 5] === 0x0a || bytes[offset + 5] === 0x0d)
  );
}

/**
 * Checks whether bytes begin with a ZIP local file header whose first entry is a USD layer
 * (.usd / .usda / .usdc), per AOUSD USDZ specification section 16.4.1.2.
 */
export function isUsdzLocalHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 30) return false;
  // PK\x03\x04
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameLen = view.getUint16(26, true);
  if (nameLen === 0 || 30 + nameLen > bytes.byteLength) return false;
  const name = new TextDecoder().decode(bytes.subarray(30, 30 + nameLen)).toLowerCase();
  return name.endsWith(".usdc") || name.endsWith(".usda") || name.endsWith(".usd");
}

export function isGzipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
}

export function isValidSpzHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SPZ_HEADER_BYTES) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== SPZ_MAGIC) return false;
  const version = view.getUint32(4, true);
  if (version < 1 || version > 3) return false;
  const numPoints = view.getUint32(8, true);
  if (numPoints === 0) return false;
  const shDegree = bytes[12];
  return shDegree <= 3;
}

export function isValidSplatSample(bytes: Uint8Array, totalSize: number): boolean {
  if (totalSize < SPLAT_STRIDE || totalSize % SPLAT_STRIDE !== 0) return false;
  const sampleCount = Math.min(Math.floor(bytes.byteLength / SPLAT_STRIDE), SPLAT_SAMPLE_COUNT);
  if (sampleCount === 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i += 1) {
    const base = i * SPLAT_STRIDE;
    const px = view.getFloat32(base, true);
    const py = view.getFloat32(base + 4, true);
    const pz = view.getFloat32(base + 8, true);
    const sx = view.getFloat32(base + 12, true);
    const sy = view.getFloat32(base + 16, true);
    const sz = view.getFloat32(base + 20, true);
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return false;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return false;
    if (sx < 0 || sy < 0 || sz < 0 || sx > 1e6 || sy > 1e6 || sz > 1e6) return false;
    const rw = (bytes[base + 28] - 128) / 128;
    const rx = (bytes[base + 29] - 128) / 128;
    const ry = (bytes[base + 30] - 128) / 128;
    const rz = (bytes[base + 31] - 128) / 128;
    const qNormSq = rw * rw + rx * rx + ry * ry + rz * rz;
    if (qNormSq < 1e-4) return false;
  }
  return true;
}

async function gunzipHeaderPrefix(blob: Blob, targetBytes: number, signal: AbortSignal): Promise<Uint8Array | null> {
  if (signal.aborted) throw abortError();
  if (typeof DecompressionStream === "undefined") return null;
  const stream = blob.stream().pipeThrough(
    new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>,
  );
  const reader = stream.getReader();
  const out = new Uint8Array(targetBytes);
  let offset = 0;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (offset < targetBytes) {
      if (signal.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.byteLength, targetBytes - offset);
      out.set(value.subarray(0, take), offset);
      offset += take;
    }
    return offset > 0 ? out.subarray(0, offset) : null;
  } catch (error) {
    if (signal.aborted || isViewerAbortError(error)) throw abortError();
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function probeScene3d({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 6) return 0;

  const head = await readBlob(file.slice(0, Math.min(file.size, PROBE_HEAD_BYTES)), signal);
  if (signal.aborted) throw abortError();

  // 1. OpenUSD Binary Crate (.usdc / .usd)
  if (isUsdCrateMagic(head)) return 3;

  // 2. OpenUSD ASCII (.usda / .usd)
  if (isUsdaHeader(head)) return 3;

  // 3. USDZ Archive (.usdz)
  if (isUsdzLocalHeader(head)) return 3;

  // 4. SPZ Compressed Gaussian Splatting (.spz)
  if (isGzipMagic(head)) {
    const gzSlice = file.slice(0, Math.min(file.size, GZIP_PROBE_SLICE_BYTES));
    const header = await gunzipHeaderPrefix(gzSlice, SPZ_HEADER_BYTES, signal);
    if (signal.aborted) throw abortError();
    if (header && isValidSpzHeader(header)) return 3;
  }

  // 5. Raw 3D Gaussian Splatting (.splat) — headerless binary format, require .splat extension + structural validation
  const lowerName = (file.name ?? "").toLowerCase();
  if (lowerName.endsWith(".splat") && isValidSplatSample(head, file.size)) {
    return 3;
  }

  return 0;
}
