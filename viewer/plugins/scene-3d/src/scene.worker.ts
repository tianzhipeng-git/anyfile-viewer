import { ViewerError } from "@anyfile/viewer-protocol";
import { isGzipMagic, isUsdaHeader, isUsdCrateMagic, isUsdzLocalHeader } from "./probe";
import { parseSplatBytes, parseSpzBlob } from "./splat-parser";
import { SCENE_3D_LIMITS, type DecodedScene3d } from "./types";
import { parseUsdBytes } from "./usd-parser";

interface WorkerRequest {
  file: File;
}

interface WorkerResponse {
  result?: DecodedScene3d;
  error?: { code: ViewerError["code"]; message: string };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { file } = event.data;
  const controller = new AbortController();

  try {
    if (file.size > SCENE_3D_LIMITS.maxInputBytes) {
      throw new ViewerError("resource-limit", "File exceeds the 256 MiB input limit.");
    }
    const headBuffer = await file.slice(0, Math.min(file.size, 4096)).arrayBuffer();
    const head = new Uint8Array(headBuffer);

    let result: DecodedScene3d;
    const transfer: Transferable[] = [];

    if (isGzipMagic(head)) {
      const cloud = await parseSpzBlob(file, controller.signal);
      transfer.push(cloud.positions.buffer, cloud.covA.buffer, cloud.covB.buffer, cloud.colors.buffer);
      result = { type: "splat", cloud };
    } else if (isUsdCrateMagic(head) || isUsdaHeader(head) || isUsdzLocalHeader(head)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const scene = parseUsdBytes(bytes, file.name, { includeTextures: true });
      for (const tex of scene.textures) {
        transfer.push(tex.bytes.buffer);
      }
      result = { type: "usd", scene };
    } else if (file.name.toLowerCase().endsWith(".splat")) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const cloud = parseSplatBytes(bytes);
      transfer.push(cloud.positions.buffer, cloud.covA.buffer, cloud.covB.buffer, cloud.colors.buffer);
      result = { type: "splat", cloud };
    } else {
      throw new ViewerError("invalid-file", "Unrecognized 3D scene or Gaussian splat format.");
    }

    const response: WorkerResponse = { result };
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(response, transfer);
  } catch (error) {
    const response: WorkerResponse = {
      error: error instanceof ViewerError
        ? { code: error.code, message: error.message }
        : { code: "invalid-file", message: error instanceof Error ? error.message : "Failed to decode 3D scene." },
    };
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(response);
  }
};
