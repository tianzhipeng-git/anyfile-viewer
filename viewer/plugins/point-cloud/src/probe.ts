import type { ProbeViewerContext } from "@anyfile/viewer-protocol";

function probePcdHeaderBytes(bytes: Uint8Array): boolean {
  const decoder = new TextDecoder("ascii");
  let pos = 0;
  let lines = 0;
  const limit = Math.min(bytes.byteLength, 65536);
  while (pos < limit && lines < 128) {
    let nl = pos;
    while (nl < limit && bytes[nl] !== 0x0a) nl++;
    const lineEnd = nl > pos && bytes[nl - 1] === 0x0d ? nl - 1 : nl;
    const text = decoder.decode(bytes.subarray(pos, lineEnd)).trim();
    pos = nl < limit ? nl + 1 : limit;
    if (!text || text.startsWith("#")) continue;
    lines++;
    if (/^DATA\s+(ascii|binary|binary_compressed)\s*$/i.test(text)) return true;
    if (/^DATA\b/i.test(text)) return false;
  }
  return false;
}

export async function probePointCloud({ file, signal }: ProbeViewerContext) {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (/\.la[sz]$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.slice(0, 375).arrayBuffer());
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return bytes.length >= 227 && new DataView(bytes.buffer).getUint32(0, true) === 0x4653414c && bytes[24] === 1 && bytes[25] <= 4 && (bytes[104] & 63) <= 10 && !(bytes[104] & 64) ? 2 as const : 0 as const;
  }
  if (file.name.toLowerCase().endsWith(".pcd")) {
    const bytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return probePcdHeaderBytes(bytes) ? 2 as const : 0 as const;
  }
  const text = await file.slice(0, 65536).text();
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  const line = text.split(/\r?\n/).find(line => line.trim() && !line.trim().startsWith("#"));
  return line && line.trim().split(/\s+/).length >= 3 && line.trim().split(/\s+/).slice(0, 3).every(value => Number.isFinite(Number(value))) ? 2 as const : 0 as const;
}
