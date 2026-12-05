import {
  abortError,
  readBlob,
  type ProbeViewerContext,
  type ViewerSupportLevel,
} from "@anyfile/viewer-protocol";
import { isDdsMagic, parseDdsHeader } from "./dds-parser";
import { isKtx1Magic, isKtx2Magic, parseKtx1Header, parseKtx2Header } from "./ktx-parser";
import { PROBE_HEADER_BYTES, type GpuTextureInfo } from "./types";

export function parseGpuTextureHeaderBytes(header: Uint8Array, fileSize: number): GpuTextureInfo | null {
  if (isDdsMagic(header)) {
    return parseDdsHeader(header, fileSize);
  }
  if (isKtx2Magic(header)) {
    return parseKtx2Header(header, fileSize);
  }
  if (isKtx1Magic(header)) {
    return parseKtx1Header(header, fileSize);
  }
  return null;
}

export async function probeGpuTexture({
  file,
  signal,
}: ProbeViewerContext): Promise<ViewerSupportLevel> {
  if (signal.aborted) throw abortError();
  if (file.size < 64) return 0;

  const headSize = Math.min(file.size, PROBE_HEADER_BYTES);
  const head = await readBlob(file.slice(0, headSize), signal);
  if (signal.aborted) throw abortError();

  if (!isDdsMagic(head) && !isKtx1Magic(head) && !isKtx2Magic(head)) {
    return 0;
  }

  try {
    const info = parseGpuTextureHeaderBytes(head, file.size);
    if (!info) return 0;
    return info.decodable ? 4 : 2;
  } catch {
    return 0;
  }
}
