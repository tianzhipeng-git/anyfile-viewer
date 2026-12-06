import { createWorkerRpcClient, type WorkerRpcClient } from "@anyfile/runtime-assets";
import { abortError, ViewerError } from "@anyfile/viewer-protocol";
import type {
  DecodedSurface,
  GpuTextureInfo,
  GpuWorkerRequest,
  GpuWorkerResponse,
  SurfaceSelection,
} from "./types";

export interface GpuTextureSession {
  open(file: File): Promise<{ info: GpuTextureInfo; surface?: DecodedSurface }>;
  decode(selection: SurfaceSelection): Promise<DecodedSurface>;
  dispose(): void;
}

export class GpuTextureWorkerClient implements GpuTextureSession {
  private worker?: Worker;
  private rpc?: WorkerRpcClient<GpuWorkerRequest, GpuWorkerResponse>;
  private nextId = 1;

  constructor(private readonly signal: AbortSignal) {}

  async open(file: File): Promise<{ info: GpuTextureInfo; surface?: DecodedSurface }> {
    const rpc = this.ensureRpc();
    const res = await rpc.send(
      { type: "open", id: this.nextId++, file },
      { expectedType: "opened" },
    );
    return { info: res.info, surface: res.surface };
  }

  async decode(selection: SurfaceSelection): Promise<DecodedSurface> {
    const rpc = this.ensureRpc();
    const res = await rpc.send(
      { type: "decode", id: this.nextId++, selection },
      { expectedType: "decoded" },
    );
    return res.surface;
  }

  private ensureRpc(): WorkerRpcClient<GpuWorkerRequest, GpuWorkerResponse> {
    if (this.rpc) return this.rpc;
    if (this.signal.aborted) throw abortError();
    if (typeof Worker === "undefined") {
      throw new ViewerError(
        "unsupported-environment",
        "Web Workers are required to decode GPU textures.",
      );
    }
    this.worker = new Worker(new URL("./decoder-worker.ts", import.meta.url), {
      type: "module",
    });
    this.rpc = createWorkerRpcClient<GpuWorkerRequest, GpuWorkerResponse>(this.worker, {
      signal: this.signal,
      workerError: () => ({
        code: "invalid-file",
        message: "GPU texture decoder worker failed.",
      }),
    });
    return this.rpc;
  }

  readonly dispose = (): void => {
    this.rpc?.dispose();
    this.rpc = undefined;
    this.worker?.terminate();
    this.worker = undefined;
  };
}
