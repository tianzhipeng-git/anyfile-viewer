import type { ViewerErrorCode } from "@anyfile/viewer-protocol";

export const RUNTIME_VERSION = "0.1.11-anyfile.1";
export const RUNTIME_BASE = `/vendor/libcdr/${RUNTIME_VERSION}/`;
export const INPUT_LIMIT = 128 * 1024 * 1024;
export const MAX_PAGES = 512;
export const MAX_SVG_LENGTH = 16 * 1024 * 1024;
export const MAX_RENDER_PIXELS = 4_000_000;

export type WorkerRequest =
  | { readonly type: "init"; readonly baseUrl: string }
  | { readonly type: "open"; readonly file: Blob }
  | { readonly type: "page"; readonly index: number };

export type WorkerResponse =
  | { readonly type: "ready" }
  | { readonly type: "opened"; readonly pages: number; readonly format: string; readonly metadata: Record<string, string> }
  | { readonly type: "page"; readonly index: number; readonly svg: string }
  | { readonly type: "error"; readonly code: ViewerErrorCode };
