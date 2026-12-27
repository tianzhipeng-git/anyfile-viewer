import { parentPort, workerData } from "node:worker_threads";
import { AgentError, type VendorAssets } from "@anyfile/viewer-protocol";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { loadDefaultVendorManifest } from "./vendor-manifest";
import type {
  WorkerInitData,
  WorkerVendorEnsureRequest,
  WorkerVendorEnsureResult,
} from "./worker-types";

const initData = (workerData ?? null) as WorkerInitData | null;
const vendorManifest = initData?.vendorManifest ?? loadDefaultVendorManifest();
const localVendor = createNodeVendorAssets(initData?.vendorRoots, vendorManifest);
const pendingVendorEnsures = new Map<number, { readonly resolve: () => void; readonly reject: (error: unknown) => void }>();
const inflightVendorEnsures = new Map<string, Promise<void>>();
let nextVendorEnsureId = 1;

function requestHostVendorAsset(path: string): Promise<void> {
  if (!parentPort || !vendorManifest[path]) {
    return Promise.reject(new AgentError("runtime-unavailable", `Runtime asset /vendor/${path} is not available locally.`));
  }
  const existing = inflightVendorEnsures.get(path);
  if (existing) return existing;
  const ensureId = nextVendorEnsureId++;
  const promise = new Promise<void>((resolve, reject) => {
    pendingVendorEnsures.set(ensureId, { resolve, reject });
    parentPort!.postMessage({ type: "vendor-ensure", ensureId, path } satisfies WorkerVendorEnsureRequest);
  }).finally(() => {
    inflightVendorEnsures.delete(path);
  });
  inflightVendorEnsures.set(path, promise);
  return promise;
}

async function withOnDemandVendor<T>(path: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const message = error instanceof Error ? error.message : "";
    if (code !== "runtime-unavailable" || !message.includes("not available locally") || !parentPort || !vendorManifest[path]) {
      throw error;
    }
    await requestHostVendorAsset(path);
    return load();
  }
}

/** Vendor asset accessor handed to extractors; fetches missing /vendor/ assets via the host on demand. */
export const vendor: VendorAssets = {
  bytes: (path) => withOnDemandVendor(path, () => localVendor.bytes(path)),
  url: (path) => withOnDemandVendor(path, () => localVendor.url(path)),
};

/** Settles a host reply for an on-demand vendor asset request. */
export function settleVendorEnsure(msg: WorkerVendorEnsureResult): void {
  const entry = pendingVendorEnsures.get(msg.ensureId);
  if (!entry) return;
  pendingVendorEnsures.delete(msg.ensureId);
  if (msg.ok) {
    entry.resolve();
  } else {
    entry.reject(
      new AgentError(
        msg.error?.code ?? "runtime-unavailable",
        msg.error?.message ?? "Failed to fetch required /vendor/ runtime asset.",
        { pluginId: msg.error?.pluginId },
      ),
    );
  }
}
