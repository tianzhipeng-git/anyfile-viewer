import { abortError, type BinarySource, type VendorAssets } from "@anyfile/viewer-protocol";
import type { JxlImage } from "jxl-oxide-wasm";
import { loadHeifRuntimeFromVendor, type HeifDecoderModule } from "./heif-runtime";
import { checkDimensions } from "./limits";
import { decodePng } from "@anyfile/viewer-rendering/png-decode";

const JXL_WASM_VENDOR_PATH = "jxl-oxide-wasm/0.12.6/jxl_oxide_wasm_bg.wasm";

/** Node-callable decode paths for `./extract`; the browser keeps its own Worker shells. */
let jxlRuntime: Promise<typeof import("jxl-oxide-wasm")> | undefined;
let heifRuntime: Promise<HeifDecoderModule> | undefined;

function loadJxlRuntime(vendor: VendorAssets) {
  jxlRuntime ??= (async () => {
    const jxl = await import("jxl-oxide-wasm");
    const wasm = await vendor.bytes(JXL_WASM_VENDOR_PATH);
    await jxl.default({ module_or_path: wasm });
    return jxl;
  })().catch((error: unknown) => {
    jxlRuntime = undefined;
    throw error;
  });
  return jxlRuntime;
}

export function loadHeifDecoder(vendor: VendorAssets) {
  heifRuntime ??= loadHeifRuntimeFromVendor(vendor).catch((error: unknown) => {
    heifRuntime = undefined;
    throw error;
  });
  return heifRuntime;
}

export interface JxlSession {
  readonly image: JxlImage;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  readonly animated: boolean;
  readonly loops: number;
}

const INITIAL_JXL_CHUNK = 64 * 1024;
const MAX_JXL_CHUNK = 4 * 1024 * 1024;
const MAX_JXL_METADATA_SCAN_BYTES = 16 * 1024 * 1024;

/**
 * Feeds JPEG XL bytes progressively; when `metadataOnly` is true, stops early for non-animated
 * images once the first keyframe is ready and caps scan volume to avoid reading oversized streams.
 * Callers must `image.free()` when done.
 */
export async function openJxl(
  source: BinarySource,
  vendor: VendorAssets,
  signal: AbortSignal,
  options?: { readonly metadataOnly?: boolean },
): Promise<JxlSession> {
  const jxl = await loadJxlRuntime(vendor);
  const image = new jxl.JxlImage();
  const metadataOnly = options?.metadataOnly === true;
  const maxBytes = metadataOnly ? Math.min(source.size, MAX_JXL_METADATA_SCAN_BYTES) : source.size;
  try {
    image.forceSrgb = true;
    let chunkSize = INITIAL_JXL_CHUNK;
    for (let offset = 0; offset < maxBytes; ) {
      if (signal.aborted) throw abortError();
      const length = Math.min(chunkSize, maxBytes - offset);
      image.feedBytes(await source.read(offset, length, signal));
      offset += length;
      image.tryInit();
      if (metadataOnly && image.loaded && image.animated === false && image.numLoadedKeyframes >= 1) break;
      if (chunkSize < MAX_JXL_CHUNK) chunkSize = Math.min(MAX_JXL_CHUNK, chunkSize * 2);
    }
    image.tryInit();
    const { width, height } = image;
    if (!image.loaded || width === undefined || height === undefined) throw new Error("JPEG XL stream is incomplete or undecodable.");
    checkDimensions(width, height);
    return { image, width, height, frameCount: Math.max(1, image.numLoadedKeyframes), animated: image.animated === true, loops: image.numLoops ?? 0 };
  } catch (error) {
    image.free();
    throw error;
  }
}

/** jxl-oxide only exposes PNG output; `encodeToPng()` consumes the wasm RenderResult by value (calling `free()` after traps with null pointer). */
export function renderJxlFrame(session: JxlSession, frameIndex: number) {
  return decodePng(session.image.render(frameIndex).encodeToPng());
}

