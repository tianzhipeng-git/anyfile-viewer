import { readBlob, ViewerError } from "@anyfile/viewer-protocol";
import { decodeTextureSurface } from "./decode-surface";
import { parseGpuTextureHeaderBytes } from "./probe";
import {
  MAX_GPU_TEXTURE_INPUT_BYTES,
  PROBE_HEADER_BYTES,
  type DecodedSurface,
  type GpuTextureInfo,
  type GpuWorkerRequest,
  type GpuWorkerResponse,
} from "./types";

let currentFile: File | null = null;
let currentInfo: GpuTextureInfo | null = null;

function createFileRangeReader(file: File) {
  return (offset: number, length: number, signal: AbortSignal) =>
    readBlob(file.slice(offset, offset + length), signal);
}

function getTransferables(surface?: DecodedSurface): Transferable[] {
  const list: Transferable[] = [];
  if (surface?.rgba8) list.push(surface.rgba8.buffer);
  if (surface?.rgba32f) list.push(surface.rgba32f.buffer);
  return list;
}

function post(response: GpuWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(response, { transfer });
}

self.addEventListener("message", (event: MessageEvent<GpuWorkerRequest>) => {
  const req = event.data;
  void handleRequest(req);
});

async function handleRequest(req: GpuWorkerRequest): Promise<void> {
  const controller = new AbortController();
  try {
    if (req.type === "open") {
      const { file } = req;
      if (file.size > MAX_GPU_TEXTURE_INPUT_BYTES) {
        throw new ViewerError(
          "resource-limit",
          `Texture size (${(file.size / (1024 * 1024)).toFixed(1)} MiB) exceeds the 256 MiB limit.`,
        );
      }
      const headSize = Math.min(file.size, PROBE_HEADER_BYTES);
      const head = await readBlob(file.slice(0, headSize), controller.signal);
      const info = parseGpuTextureHeaderBytes(head, file.size);
      if (!info) {
        throw new ViewerError("invalid-file", "Unrecognized GPU texture format.");
      }

      currentFile = file;
      currentInfo = info;

      if (!info.decodable) {
        post({ type: "opened", id: req.id, info });
        return;
      }

      const surface = await decodeTextureSurface(
        info,
        createFileRangeReader(file),
        { mipLevel: 0, faceIndex: 0, layerIndex: 0, depthIndex: 0, cubemapCross: false },
        controller.signal,
      );
      post({ type: "opened", id: req.id, info, surface }, getTransferables(surface));
      return;
    }

    if (req.type === "decode") {
      if (!currentFile || !currentInfo) {
        throw new ViewerError("invalid-file", "No GPU texture is currently loaded.");
      }
      const surface = await decodeTextureSurface(
        currentInfo,
        createFileRangeReader(currentFile),
        req.selection,
        controller.signal,
      );
      post({ type: "decoded", id: req.id, surface }, getTransferables(surface));
    }
  } catch (error) {
    const code =
      error instanceof ViewerError &&
      (error.code === "resource-limit" || error.code === "unsupported-environment")
        ? error.code
        : "invalid-file";
    const message = error instanceof Error ? error.message : "Failed to decode GPU texture.";
    post({ type: "error", id: req.id, code, message });
  }
}
