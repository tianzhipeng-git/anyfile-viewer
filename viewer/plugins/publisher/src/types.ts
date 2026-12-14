export const INPUT_LIMIT = 128 * 1024 * 1024;
export const MAX_PAGES = 512;
export const MAX_SVG_LENGTH = 16 * 1024 * 1024;
export const MAX_RENDER_PIXELS = 25_000_000;
export const RUNTIME_BASE = "/vendor/libmspub/0.1.6-anyfile.1/";

export type PublisherErrorCode = "invalid-file" | "resource-limit" | "unsupported-environment";

export type WorkerRequest =
  | { type: "init"; baseUrl: string }
  | { type: "open"; file: Blob }
  | { type: "page"; index: number };

export type WorkerResponse =
  | { type: "ready" }
  | { type: "opened"; pages: number; metadata: Record<string, string> }
  | { type: "page"; svg: string }
  | { type: "error"; code: PublisherErrorCode };
