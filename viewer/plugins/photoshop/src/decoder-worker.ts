/// <reference lib="webworker" />

import { abortError } from "@anyfile/viewer-protocol";
import {
  decodePhotoshopCompositeFromSource,
  FULL_PREVIEW_MAX_EDGE,
  FULL_PREVIEW_MAX_PIXELS,
} from "./composite-decode";
import { decodePhotoshop } from "./decode";
import { inspectPhotoshopHeader, PHOTOSHOP_HEADER_BYTES } from "./format";
import { inspectPhotoshopFromSource, type AsyncBinarySource } from "./range-inspect";
import type { PhotoshopLayerSummary, PhotoshopWorkerRequest, PhotoshopWorkerResponse } from "./types";

const MAX_DIRECT_DECODE_BYTES = 64 * 1024 * 1024;
const worker = self as unknown as DedicatedWorkerGlobalScope;

function createFileBinarySource(file: File): AsyncBinarySource {
  return {
    name: file.name,
    size: file.size,
    async read(offset, length, signal) {
      if (signal?.aborted) throw abortError();
      const end = Math.min(file.size, offset + length);
      const buffer = await file.slice(offset, end).arrayBuffer();
      if (signal?.aborted) throw abortError();
      return new Uint8Array(buffer);
    },
  };
}

worker.addEventListener("message", (event: MessageEvent<PhotoshopWorkerRequest>) => {
  void handleMessage(event.data);
});

async function handleMessage(request: PhotoshopWorkerRequest): Promise<void> {
  if (request.type !== "decode") return;
  try {
    const { file } = request;
    const header = inspectPhotoshopHeader(new Uint8Array(await file.slice(0, PHOTOSHOP_HEADER_BYTES).arrayBuffer()));
    if (!header) throw new Error("Not a valid Photoshop PSD/PSB document.");
    const pixels = header.width * header.height;
    const useDirectDecode =
      file.size <= MAX_DIRECT_DECODE_BYTES
      && header.width <= FULL_PREVIEW_MAX_EDGE
      && header.height <= FULL_PREVIEW_MAX_EDGE
      && Number.isSafeInteger(pixels)
      && pixels <= FULL_PREVIEW_MAX_PIXELS;

    let decoded: {
      readonly info: Extract<PhotoshopWorkerResponse, { type: "decoded" }>["info"];
      readonly rgba: Uint8ClampedArray<ArrayBuffer>;
      readonly layers: readonly PhotoshopLayerSummary[];
    };
    if (useDirectDecode) {
      decoded = decodePhotoshop(await file.arrayBuffer());
    } else {
      const source = createFileBinarySource(file);
      const signal = new AbortController().signal;
      const inspection = await inspectPhotoshopFromSource(source, signal);
      const composite = await decodePhotoshopCompositeFromSource(source, inspection, signal);
      decoded = { info: composite.info, rgba: composite.rgba, layers: inspection.layers };
    }
    const response: PhotoshopWorkerResponse = { type: "decoded", id: request.id, ...decoded };
    worker.postMessage(response, [decoded.rgba.buffer]);
  } catch (error) {
    const response: PhotoshopWorkerResponse = {
      type: "error",
      id: request.id,
      code: error instanceof RangeError ? "resource-limit" : "invalid-file",
      message: error instanceof RangeError ? "Photoshop document exceeds the safe preview limit." : "Photoshop document could not be decoded.",
    };
    worker.postMessage(response);
  }
}
