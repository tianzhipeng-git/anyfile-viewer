import { INPUT_LIMIT, MAX_PAGES, MAX_SVG_LENGTH } from "./types";

/** Exports of `cdr.mjs` built by `tools/libcdr-build`. */
export interface CorelDrawModule {
  setIcuData(bytes: Uint8Array): void;
  openCorelDraw(bytes: Uint8Array): number;
  pageSvg(index: number): string;
  documentMeta(): string;
  documentFormat(): string;
}

export type EngineErrorCode = "invalid-file" | "resource-limit";

export class EngineError extends Error {
  constructor(readonly code: EngineErrorCode) {
    super(code);
  }
}

export interface OpenedCorelDraw {
  readonly pages: number;
  readonly format: "cdr" | "cmx";
  readonly metadata: Record<string, string>;
}

/** Parses document metadata JSON returned by the Embind adapter, ignoring malformed values. */
export function parseMetadataJson(raw: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) out[key] = value.trim();
    }
    return out;
  } catch {
    return {};
  }
}

/** Loads a `.cdr`/`.cmx` file into the stateful libcdr module and returns its page count & metadata. */
export function openDrawing(module: CorelDrawModule, bytes: Uint8Array): OpenedCorelDraw {
  if (bytes.byteLength === 0) throw new EngineError("invalid-file");
  if (bytes.byteLength > INPUT_LIMIT) throw new EngineError("resource-limit");
  const pages = module.openCorelDraw(bytes);
  if (pages === 0) throw new EngineError("invalid-file");
  if (pages < 0 || pages > MAX_PAGES) throw new EngineError("resource-limit");
  const format = module.documentFormat() === "cmx" ? "cmx" : "cdr";
  return { pages, format, metadata: parseMetadataJson(module.documentMeta()) };
}

/** Returns the SVG string for one page of the drawing last opened via `openDrawing`. */
export function readPageSvg(module: CorelDrawModule, index: number): string {
  const svg = module.pageSvg(index);
  if (svg.length > MAX_SVG_LENGTH) throw new EngineError("resource-limit");
  if (!svg) throw new EngineError("invalid-file");
  return svg;
}
