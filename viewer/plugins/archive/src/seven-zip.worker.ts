import { importRuntime } from "@anyfile/runtime-assets";

import {
  SEVEN_ZIP_SIZE_LIMIT,
  listSevenZipEntries,
  readSevenZipEntry,
  type SevenZipArchiveModule,
} from "./parsers/seven-zip";

let modPromise: Promise<SevenZipArchiveModule> | undefined;
let cachedBytes: Uint8Array | undefined;

async function loadModule(runtime: string): Promise<SevenZipArchiveModule> {
  modPromise ??= (async () => {
    const factory = await importRuntime<{ default(): Promise<SevenZipArchiveModule> }>(runtime);
    return factory.default();
  })().catch((error: unknown) => {
    modPromise = undefined;
    throw error;
  });
  try {
    return await modPromise;
  } catch {
    throw new Error("unsupported-environment");
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "list") {
      const file = data.file as File;
      if (file.size > SEVEN_ZIP_SIZE_LIMIT) throw new Error("resource-limit");
      cachedBytes = new Uint8Array(await file.arrayBuffer());
      const mod = await loadModule(data.runtime as string);
      self.postMessage({ id: data.id, result: listSevenZipEntries(cachedBytes, mod) });
    } else if (data.type === "read") {
      if (!cachedBytes) throw new Error("invalid-file");
      const mod = await loadModule(data.runtime as string);
      const bytes = readSevenZipEntry(cachedBytes, mod, data.path as string, data.limit as number, true);
      self.postMessage({ id: data.id, result: bytes }, { transfer: [bytes.buffer] });
    }
  } catch (error) {
    const code = error instanceof Error &&
      ["protected", "invalid-file", "resource-limit", "target-not-found", "unsupported-environment"].includes(error.message)
      ? error.message
      : error instanceof WebAssembly.RuntimeError
        ? "resource-limit"
        : "invalid-file";
    self.postMessage({ id: data.id, error: code });
  }
};
