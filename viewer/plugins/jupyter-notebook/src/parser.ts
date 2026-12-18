import { ViewerError } from "@anyfile/viewer-protocol";

export const MAX_NOTEBOOK_BYTES = 128 * 1024 * 1024;
export const MAX_CELLS = 20_000;
export const MAX_OUTPUTS_PER_CELL = 500;
const MAX_SOURCE_CHARS = 1_000_000;
const MAX_TEXT_OUTPUT_CHARS = 64_000;

export type NotebookOutput =
  | { readonly kind: "stream"; readonly name: string; readonly text: string }
  | { readonly kind: "result"; readonly text: string; readonly mimeTypes: readonly string[]; readonly images: readonly NotebookImage[] }
  | { readonly kind: "error"; readonly name: string; readonly value: string; readonly traceback: string }
  | { readonly kind: "unknown"; readonly type: string };

export type NotebookImage = { readonly mimeType: string; readonly byteLength: number; readonly placeholder: string };

export type NotebookCell = {
  readonly index: number;
  readonly cellType: "code" | "markdown" | "raw" | "unknown";
  readonly source: string;
  readonly executionCount: number | null;
  readonly outputs: readonly NotebookOutput[];
};

export type NotebookDocument = {
  readonly nbformat: number;
  readonly nbformatMinor: number;
  readonly kernelName: string | null;
  readonly language: string | null;
  readonly kernelLanguage: string | null;
  readonly cells: readonly NotebookCell[];
  readonly warnings: readonly string[];
};

type JsonObject = Record<string, unknown>;

function invalid(message: string): never {
  throw new ViewerError("invalid-file", message);
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Jupyter stores multi-line strings as either a string or an array of lines. */
function joinedText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join("");
  return null;
}

function textValue(value: unknown, fallback = ""): string {
  return joinedText(value) ?? fallback;
}

function clampText(value: string, limit: number, where: string, warnings: string[]): string {
  if (value.length <= limit) return value;
  warnings.push(`${where} truncated to ${limit} characters.`);
  return `${value.slice(0, limit)}\n… (truncated)`;
}

const IMAGE_MIME_TYPES: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/gif": "GIF",
  "image/webp": "WebP",
  "image/svg+xml": "SVG",
  "image/bmp": "BMP",
};

function imagePlaceholder(mimeType: string, raw: string): NotebookImage {
  const label = IMAGE_MIME_TYPES[mimeType] ?? mimeType;
  // base64 payloads carry ~3/4 of their length as bytes; svg may be plain text so report chars.
  const byteLength = mimeType === "image/svg+xml" ? new TextEncoder().encode(raw).byteLength : Math.floor(raw.length * 0.75);
  return {
    mimeType,
    byteLength,
    placeholder: `[${label} image, ${byteLength} bytes — not displayed]`,
  };
}

function parseDataOutput(data: JsonObject): { text: string; mimeTypes: string[]; images: NotebookImage[] } {
  const mimeTypes = Object.keys(data).sort();
  const images: NotebookImage[] = [];
  for (const mimeType of mimeTypes) {
    if (IMAGE_MIME_TYPES[mimeType]) {
      const raw = joinedText(data[mimeType]) ?? "";
      images.push(imagePlaceholder(mimeType, raw));
    }
  }
  const textMime = ["text/plain", "text/markdown", "text/html", "application/json"].find((mime) => mime in data);
  const text = textMime ? textValue(data[textMime]) : "";
  return { text, mimeTypes: mimeTypes.filter((mime) => !IMAGE_MIME_TYPES[mime]), images };
}

function parseOutput(raw: unknown): NotebookOutput {
  if (!isObject(raw)) return { kind: "unknown", type: "invalid" };
  const type = typeof raw.output_type === "string" ? raw.output_type : "unknown";
  if (type === "stream") {
    return { kind: "stream", name: typeof raw.name === "string" ? raw.name : "stdout", text: textValue(raw.text) };
  }
  if (type === "execute_result" || type === "display_data") {
    if (isObject(raw.data)) return { kind: "result", ...parseDataOutput(raw.data) };
    const text = textValue(raw.text);
    return { kind: "result", text, mimeTypes: text ? ["text/plain"] : [], images: [] };
  }
  if (type === "error") {
    const traceback = Array.isArray(raw.traceback) ? raw.traceback.filter((line) => typeof line === "string").join("\n") : "";
    return {
      kind: "error",
      name: typeof raw.ename === "string" ? raw.ename : "Error",
      value: typeof raw.evalue === "string" ? raw.evalue : "",
      traceback,
    };
  }
  return { kind: "unknown", type };
}

function parseCell(raw: unknown, index: number, warnings: string[]): NotebookCell | null {
  if (!isObject(raw)) {
    warnings.push(`Cell ${index + 1} is not an object and was skipped.`);
    return null;
  }
  const cellType = raw.cell_type === "code" || raw.cell_type === "markdown" || raw.cell_type === "raw"
    ? raw.cell_type
    : "unknown";
  const source = clampText(textValue(raw.source), MAX_SOURCE_CHARS, `Cell ${index + 1} source`, warnings);
  const executionCount = typeof raw.execution_count === "number" && Number.isFinite(raw.execution_count)
    ? raw.execution_count
    : null;
  const rawOutputs = Array.isArray(raw.outputs) ? raw.outputs : [];
  const outputs: NotebookOutput[] = [];
  for (const output of rawOutputs.slice(0, MAX_OUTPUTS_PER_CELL)) {
    const parsed = parseOutput(output);
    outputs.push(parsed.kind === "stream"
      ? { ...parsed, text: clampText(parsed.text, MAX_TEXT_OUTPUT_CHARS, `Cell ${index + 1} output`, warnings) }
      : parsed.kind === "result"
        ? { ...parsed, text: clampText(parsed.text, MAX_TEXT_OUTPUT_CHARS, `Cell ${index + 1} output`, warnings) }
        : parsed);
  }
  return { index, cellType, source, executionCount, outputs };
}

export function parseNotebook(value: unknown): NotebookDocument {
  if (!isObject(value)) invalid("The file is not a valid Jupyter notebook.");
  if (typeof value.nbformat !== "number" || !Number.isFinite(value.nbformat)) {
    invalid("The notebook is missing a numeric nbformat.");
  }
  if (value.nbformat < 3) invalid(`Unsupported notebook format version ${value.nbformat}.`);
  if (!Array.isArray(value.cells)) invalid("The notebook has no cells array.");
  if (value.cells.length > MAX_CELLS) invalid(`The notebook has more than ${MAX_CELLS} cells.`);

  const metadata = isObject(value.metadata) ? value.metadata : {};
  const kernelspec = isObject(metadata.kernelspec) ? metadata.kernelspec : {};
  const languageInfo = isObject(metadata.language_info) ? metadata.language_info : {};
  const kernelName = typeof kernelspec.name === "string" ? kernelspec.name : null;
  const kernelLanguage = typeof kernelspec.language === "string" ? kernelspec.language : null;
  const language = typeof languageInfo.name === "string"
    ? languageInfo.name
    : typeof languageInfo.display_name === "string" ? languageInfo.display_name : null;

  const warnings: string[] = [];
  const cells: NotebookCell[] = [];
  value.cells.forEach((raw, index) => {
    const cell = parseCell(raw, index, warnings);
    if (cell) cells.push(cell);
  });

  return {
    nbformat: value.nbformat,
    nbformatMinor: typeof value.nbformat_minor === "number" ? value.nbformat_minor : 0,
    kernelName,
    language,
    kernelLanguage,
    cells,
    warnings,
  };
}

export function parseNotebookText(text: string): NotebookDocument {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    invalid("The file is not valid JSON and is not a Jupyter notebook.");
  }
  return parseNotebook(root);
}
