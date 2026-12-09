/// <reference lib="webworker" />

import { CfbfError } from "./cfbf";
import { DocParseError } from "./doc";
import { MAX_FILE_BYTES, type LegacyOfficeModel } from "./model";
import { LegacyOfficeInvalidFile, parseLegacyOfficeBytes, parseLegacyOfficeSource } from "./parse";
import { PptParseError } from "./ppt";
import { RtfParseError } from "./rtf";

export type LegacyWorkerRequest = {
  readonly file: Blob;
  readonly fileName: string;
};

export type LegacyWorkerResponse =
  | { readonly type: "done"; readonly model: LegacyOfficeModel }
  | { readonly type: "error"; readonly code: "invalid-file" | "resource-limit" | "encrypted"; readonly message: string };

const workerScope = self as DedicatedWorkerGlobalScope;

function collectImageTransferables(model: LegacyOfficeModel): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  for (const image of model.images) {
    const buf = image.bytes.buffer;
    if (buf instanceof ArrayBuffer && image.bytes.byteOffset === 0 && image.bytes.byteLength === buf.byteLength) {
      seen.add(buf);
    }
  }
  return [...seen];
}

workerScope.onmessage = async (event: MessageEvent<LegacyWorkerRequest>) => {
  const { file, fileName } = event.data;
  try {
    if (file.size > MAX_FILE_BYTES) {
      workerScope.postMessage({ type: "error", code: "resource-limit", message: "File exceeds 128 MiB limit." } satisfies LegacyWorkerResponse);
      return;
    }

    let model: LegacyOfficeModel;
    if (typeof FileReaderSync !== "undefined") {
      const reader = new FileReaderSync();
      model = parseLegacyOfficeSource(
        {
          size: file.size,
          readSync(offset, target) {
            if (offset >= file.size || target.byteLength === 0) return 0;
            const end = Math.min(file.size, offset + target.byteLength);
            const chunk = new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, end)));
            target.set(chunk);
            return chunk.byteLength;
          },
        },
        fileName,
      );
    } else {
      model = parseLegacyOfficeBytes(new Uint8Array(await file.arrayBuffer()), fileName);
    }

    const transfer = collectImageTransferables(model);
    workerScope.postMessage({ type: "done", model } satisfies LegacyWorkerResponse, transfer);
  } catch (error) {
    if (error instanceof LegacyOfficeInvalidFile) {
      workerScope.postMessage({ type: "error", code: "invalid-file", message: error.message } satisfies LegacyWorkerResponse);
      return;
    }
    if (error instanceof CfbfError || error instanceof DocParseError || error instanceof PptParseError || error instanceof RtfParseError) {
      const code = error.code === "resource-limit"
        ? "resource-limit"
        : /encrypted|password/i.test(error.message)
          ? "encrypted"
          : "invalid-file";
      workerScope.postMessage({ type: "error", code, message: error.message } satisfies LegacyWorkerResponse);
      return;
    }
    workerScope.postMessage({
      type: "error",
      code: "invalid-file",
      message: error instanceof Error ? error.message : String(error),
    } satisfies LegacyWorkerResponse);
  }
};
