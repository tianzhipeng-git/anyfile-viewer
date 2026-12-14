import { importRuntime } from "@anyfile/runtime-assets";
import { EngineError, openPublication, readPageSvg, type PublisherModule } from "./engine";
import type { WorkerRequest, WorkerResponse } from "./types";

let engine: PublisherModule | undefined;

const send = (response: WorkerResponse) => self.postMessage(response);

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === "init") {
      const { default: create } = await importRuntime<{
        default(options: Record<string, unknown>): Promise<PublisherModule>;
      }>(`${data.baseUrl}mspub.mjs`);
      engine = await create({
        locateFile: (name: string) => `${data.baseUrl}${name}`,
        print: () => {},
        printErr: () => {},
      });
      const response = await fetch(`${data.baseUrl}converters.dat`);
      if (!response.ok) throw new Error("ICU data fetch failed");
      engine.setIcuData(new Uint8Array(await response.arrayBuffer()));
      send({ type: "ready" });
    } else if (data.type === "open") {
      if (!engine) throw new Error("Publisher engine not initialized");
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      const opened = openPublication(engine, bytes);
      send({ type: "opened", pages: opened.pages, metadata: opened.metadata });
    } else {
      if (!engine) throw new Error("Publisher engine not initialized");
      send({ type: "page", svg: readPageSvg(engine, data.index) });
    }
  } catch (error) {
    const code =
      data.type === "init"
        ? "unsupported-environment"
        : error instanceof EngineError
          ? error.code
          : "invalid-file";
    send({ type: "error", code });
  }
};
