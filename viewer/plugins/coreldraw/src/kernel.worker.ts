import { importRuntime } from "@anyfile/runtime-assets";
import { EngineError, openDrawing, readPageSvg, type CorelDrawModule } from "./engine";
import { INPUT_LIMIT, type WorkerRequest, type WorkerResponse } from "./types";

let engine: CorelDrawModule | undefined;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

async function fetchBinary(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url} (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

async function initialize(baseUrl: string): Promise<void> {
  const { default: create } = await importRuntime<{
    default(options: Record<string, unknown>): Promise<CorelDrawModule>;
  }>(new URL("cdr.mjs", baseUrl).href);
  const [wasmBinary, icuData] = await Promise.all([
    fetchBinary(new URL("cdr.wasm", baseUrl).href),
    fetchBinary(new URL("converters.dat", baseUrl).href),
  ]);
  const instance = await create({ wasmBinary, print: () => {}, printErr: () => {} });
  instance.setIcuData(icuData);
  engine = instance;
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === "init") {
      await initialize(data.baseUrl);
      post({ type: "ready" });
    } else if (data.type === "open") {
      if (!engine) {
        post({ type: "error", code: "unsupported-environment" });
        return;
      }
      if (data.file.size === 0) {
        post({ type: "error", code: "invalid-file" });
        return;
      }
      if (data.file.size > INPUT_LIMIT) {
        post({ type: "error", code: "resource-limit" });
        return;
      }
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      const opened = openDrawing(engine, bytes);
      post({ type: "opened", pages: opened.pages, format: opened.format, metadata: opened.metadata });
    } else {
      if (!engine) {
        post({ type: "error", code: "unsupported-environment" });
        return;
      }
      post({ type: "page", index: data.index, svg: readPageSvg(engine, data.index) });
    }
  } catch (error) {
    if (error instanceof EngineError) {
      post({ type: "error", code: error.code });
    } else {
      post({ type: "error", code: data.type === "init" ? "unsupported-environment" : "invalid-file" });
    }
  }
};
