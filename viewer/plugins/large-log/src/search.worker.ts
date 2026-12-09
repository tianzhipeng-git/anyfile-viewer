/// <reference lib="webworker" />

import { isViewerAbortError } from "@anyfile/viewer-protocol";

import {
  createBlobChunkReader,
  runStreamingSearch,
  type SearchFilterOptions,
  type SearchProgressUpdate,
} from "./search-engine";

export type SearchWorkerRequest =
  | { type: "search"; id: number; file: Blob; options: SearchFilterOptions }
  | { type: "cancel"; id: number };

export type SearchWorkerResponse =
  | { type: "progress"; id: number; update: SearchProgressUpdate }
  | { type: "error"; id: number; message: string };

const workerScope = self as DedicatedWorkerGlobalScope;
let activeId = 0;
let activeController: AbortController | undefined;

workerScope.onmessage = async (event: MessageEvent<SearchWorkerRequest>) => {
  const request = event.data;
  if (request.type === "cancel") {
    if (request.id === activeId) {
      activeController?.abort();
      activeController = undefined;
    }
    return;
  }

  activeController?.abort();
  activeId = request.id;
  const controller = new AbortController();
  activeController = controller;

  try {
    const reader = createBlobChunkReader(request.file);
    await runStreamingSearch(reader, request.options, controller.signal, (update) => {
      if (controller.signal.aborted || activeId !== request.id) return;
      workerScope.postMessage({
        type: "progress",
        id: request.id,
        update,
      } satisfies SearchWorkerResponse);
    });
  } catch (error) {
    if (isViewerAbortError(error) || controller.signal.aborted || activeId !== request.id) {
      return;
    }
    workerScope.postMessage({
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    } satisfies SearchWorkerResponse);
  } finally {
    if (activeController === controller) {
      activeController = undefined;
    }
  }
};
