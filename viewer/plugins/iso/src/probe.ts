import type { ProbeViewerContext, ViewerSupportLevel } from "@anyfile/viewer-protocol";

const SECTOR_SIZE = 2048;
const VOLUME_DESCRIPTOR_OFFSET = 16 * SECTOR_SIZE; // byte 32768
const PROBE_BYTES = VOLUME_DESCRIPTOR_OFFSET + 2 * SECTOR_SIZE; // header + primary descriptor

function ascii(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

/**
 * An ISO 9660 image begins at sector 16 with a volume descriptor whose bytes 1..5 are
 * "CD001" and whose type byte is 1 (primary) or 2 (supplementary/Joliet). Files that only
 * carry the "CD001" signature deeper in a hybrid header still route here.
 */
export async function probeIso({ file, signal }: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (file.size < VOLUME_DESCRIPTOR_OFFSET + 7) return 0;
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, Math.min(file.size, PROBE_BYTES)).arrayBuffer());
  } catch {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return 0;
  }
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (head.length < VOLUME_DESCRIPTOR_OFFSET + 7) return 0;

  // Scan up to a few descriptors for a primary/supplementary CD001 record.
  for (let index = 0; index < 8; index += 1) {
    const offset = VOLUME_DESCRIPTOR_OFFSET + index * SECTOR_SIZE;
    if (offset + 7 > head.length) break;
    const type = head[offset];
    if (ascii(head.subarray(offset + 1, offset + 6)) !== "CD001") return index === 0 ? 0 : 1;
    if (type === 255) return index === 0 ? 0 : 1;
    if (type === 1 || type === 2) return 4;
  }
  return 0;
}
