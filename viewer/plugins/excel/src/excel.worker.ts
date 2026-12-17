/// <reference lib="webworker" />

import { readBlob } from "@anyfile/viewer-protocol";
import type { WorkBook } from "xlsx";

import {
  ExcelWorkbookError,
  MAX_FILE_BYTES,
  hasZipSignature,
  parseDenseWorkbook,
  readDensePage,
  requiresZipContainer,
  type SheetMetrics,
} from "./workbook";

export type ExcelWorkerRequest =
  | { type: "open"; id: number; file: Blob; fileName: string }
  | { type: "page"; id: number; sheetIndex: number; requestedPage: number; pageSize: number; locale: string };

export type ExcelWorkerResponse =
  | { type: "opened"; id: number; sheets: SheetMetrics[] }
  | { type: "page"; id: number; rowOffset: number; rows: string[][] }
  | { type: "error"; id: number; code: "invalid-file" | "resource-limit" | "open-failed"; message: string };

const workerScope = self as DedicatedWorkerGlobalScope;

let workbook: WorkBook | undefined;
let sheetMetrics: SheetMetrics[] = [];

workerScope.onmessage = async (event: MessageEvent<ExcelWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === "open") {
      workbook = undefined;
      sheetMetrics = [];
      if (request.file.size > MAX_FILE_BYTES) {
        throw new ExcelWorkbookError("resource-limit", "Workbook exceeds the 128 MiB limit.");
      }
      const controller = new AbortController();
      if (requiresZipContainer(request.fileName)) {
        const header = await readBlob(request.file.slice(0, 4), controller.signal);
        if (!hasZipSignature(header)) {
          throw new ExcelWorkbookError("invalid-file", "Invalid ZIP workbook header.");
        }
      }
      const bytes = await readBlob(request.file.slice(0, request.file.size), controller.signal);
      const parsed = parseDenseWorkbook(bytes, "Workbook exceeds the cell or worksheet limit.", request.fileName);
      workbook = parsed.workbook;
      sheetMetrics = parsed.sheets;
      workerScope.postMessage({ type: "opened", id: request.id, sheets: sheetMetrics } satisfies ExcelWorkerResponse);
      return;
    }

    const metrics = sheetMetrics[request.sheetIndex];
    const sheet = metrics && workbook ? workbook.Sheets[metrics.name] : undefined;
    const page = metrics
      ? readDensePage(sheet, metrics, request.requestedPage, request.pageSize, request.locale)
      : { rowOffset: 0, rows: [] };
    workerScope.postMessage({ type: "page", id: request.id, ...page } satisfies ExcelWorkerResponse);
  } catch (error) {
    const code = error instanceof ExcelWorkbookError ? error.code : "invalid-file";
    workerScope.postMessage({
      type: "error",
      id: request.id,
      code,
      message: error instanceof Error ? error.message : String(error),
    } satisfies ExcelWorkerResponse);
  }
};
