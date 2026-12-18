import { createWorkerRpcClient, type WorkerRpcClient } from "@anyfile/runtime-assets";
import { ViewerError, abortError, readBlob } from "@anyfile/viewer-protocol";
import type { WorkBook } from "xlsx";

import type { ExcelWorkerRequest, ExcelWorkerResponse } from "./excel.worker";
import {
  ExcelWorkbookError,
  MAX_FILE_BYTES,
  hasZipSignature,
  parseDenseWorkbook,
  readDensePage,
  requiresZipContainer,
  type SheetMetrics,
} from "./workbook";

const WORKER_TIMEOUT_MS = 120_000;

export type ExcelPageData = {
  readonly rowOffset: number;
  readonly rows: string[][];
};

export interface ExcelSession {
  readonly sheets: readonly SheetMetrics[];
  getPage(sheetIndex: number, requestedPage: number, pageSize: number, locale: string): ExcelPageData | Promise<ExcelPageData>;
  dispose(): void;
}

type SessionMessages = {
  tooLarge: string;
  invalid: string;
  damaged: string;
  openFailed: string;
};

async function openDirectSession(
  file: File,
  signal: AbortSignal,
  messages: SessionMessages,
): Promise<ExcelSession> {
  if (signal.aborted) throw abortError();
  if (requiresZipContainer(file.name)) {
    const header = await readBlob(file.slice(0, 4), signal);
    if (signal.aborted) throw abortError();
    if (!hasZipSignature(header)) {
      throw new ViewerError("invalid-file", messages.invalid);
    }
  }
  const bytes = await readBlob(file.slice(0, file.size), signal);
  if (signal.aborted) throw abortError();

  let parsed: { workbook: WorkBook; sheets: SheetMetrics[] };
  try {
    parsed = parseDenseWorkbook(bytes, messages.tooLarge, file.name);
  } catch (error) {
    if (error instanceof ExcelWorkbookError) {
      throw new ViewerError(error.code, error.code === "resource-limit" ? messages.tooLarge : messages.invalid, { cause: error });
    }
    throw new ViewerError("invalid-file", messages.damaged, { cause: error });
  }

  let workbook: WorkBook | undefined = parsed.workbook;
  const sheets = parsed.sheets;
  return {
    sheets,
    getPage(sheetIndex, requestedPage, pageSize, locale) {
      const metrics = sheets[sheetIndex];
      if (!metrics || !workbook) return { rowOffset: 0, rows: [] };
      return readDensePage(workbook.Sheets[metrics.name], metrics, requestedPage, pageSize, locale);
    },
    dispose() {
      workbook = undefined;
    },
  };
}

async function openWorkerSession(
  file: File,
  signal: AbortSignal,
  messages: SessionMessages,
): Promise<ExcelSession> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./excel.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return openDirectSession(file, signal, messages);
  }

  let nextId = 1;
  const rpc: WorkerRpcClient<ExcelWorkerRequest, ExcelWorkerResponse> = createWorkerRpcClient(worker, {
    signal,
    timeoutError: () => ({ code: "resource-limit", message: messages.tooLarge }),
    workerError: () => ({ code: "open-failed", message: messages.openFailed }),
  });

  try {
    const opened = await rpc.send(
      { type: "open", id: nextId++, file, fileName: file.name },
      { expectedType: "opened", timeoutMs: WORKER_TIMEOUT_MS },
    );
    return {
      sheets: opened.sheets,
      async getPage(sheetIndex, requestedPage, pageSize, locale) {
        const page = await rpc.send(
          { type: "page", id: nextId++, sheetIndex, requestedPage, pageSize, locale },
          { expectedType: "page", timeoutMs: WORKER_TIMEOUT_MS },
        );
        return { rowOffset: page.rowOffset, rows: page.rows };
      },
      dispose() {
        rpc.dispose();
      },
    };
  } catch (error) {
    rpc.dispose();
    if (error instanceof ViewerError) {
      if (error.code === "resource-limit") throw new ViewerError("resource-limit", messages.tooLarge, { cause: error });
      if (error.code === "invalid-file") throw new ViewerError("invalid-file", messages.invalid, { cause: error });
      throw error;
    }
    throw error;
  }
}

export async function openExcelSession(
  file: File,
  signal: AbortSignal,
  messages: SessionMessages,
): Promise<ExcelSession> {
  if (signal.aborted) throw abortError();
  if (file.size > MAX_FILE_BYTES) {
    throw new ViewerError("resource-limit", messages.tooLarge);
  }
  if (typeof Worker === "undefined") {
    return openDirectSession(file, signal, messages);
  }
  return openWorkerSession(file, signal, messages);
}
