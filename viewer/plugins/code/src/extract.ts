import {
  AgentError,
  abortError,
  mapExtractorError,
  readFilteredLines,
  type ExtractContext,
  type InspectPayload,
  type ReadParams,
  type ReadResult,
  type StructuredExtractor,
} from "@anyfile/viewer-protocol";

import { resolveEncodingLabel } from "./encodings";
import { modeForFileName } from "./modes";

const PLUGIN_ID = "ace-code-text";
const MAX_EXTRACT_BYTES = 16 * 1024 * 1024;

function decodeTextBytes(bytes: Uint8Array): { readonly encoding: string; readonly text: string } {
  const encoding = resolveEncodingLabel("", bytes);
  if (encoding !== "utf-16le" && encoding !== "utf-16be") {
    for (let index = 0; index < bytes.byteLength; index += 1) {
      if (bytes[index] === 0) {
        throw new AgentError("invalid-file", "File contains NUL bytes and is not readable text.", {
          pluginId: PLUGIN_ID,
        });
      }
    }
  }

  try {
    return {
      encoding,
      text: new TextDecoder(encoding, { fatal: true }).decode(bytes),
    };
  } catch {
    return {
      encoding: "windows-1252",
      text: new TextDecoder("windows-1252").decode(bytes),
    };
  }
}

async function loadTextDocument(context: ExtractContext): Promise<{
  readonly encoding: string;
  readonly lines: readonly string[];
}> {
  if (context.signal.aborted) throw abortError();
  if (context.source.size > MAX_EXTRACT_BYTES) {
    throw new AgentError("resource-limit", "Text file exceeds the 16 MiB extraction limit.", {
      pluginId: PLUGIN_ID,
    });
  }
  const bytes = context.source.size > 0
    ? await context.source.read(0, context.source.size, context.signal)
    : new Uint8Array(0);
  if (context.signal.aborted) throw abortError();

  const { encoding, text } = decodeTextBytes(bytes);
  const lines = text.length === 0 ? [] : text.split(/\r\n|\n|\r/);
  return { encoding, lines };
}

function mapError(error: unknown): never {
  return mapExtractorError(error, PLUGIN_ID, {
    fallbackMessage: "Failed to read text file.",
    preserveErrorMessage: true,
  });
}

const codeExtractor: StructuredExtractor = {
  async inspect(context: ExtractContext): Promise<InspectPayload> {
    try {
      const { encoding, lines } = await loadTextDocument(context);
      return {
        metadata: {
          sizeBytes: context.source.size,
          encoding,
          language: modeForFileName(context.file.name),
          lineCount: lines.length,
        },
        targets: [
          {
            id: "content",
            title: context.file.name,
            kind: "entry",
            size: lines.length,
          },
        ],
      };
    } catch (error) {
      mapError(error);
    }
  },

  async read(context: ExtractContext, params: ReadParams): Promise<ReadResult> {
    try {
      if (params.target !== undefined && params.target !== "content") {
        throw new AgentError("target-not-found", `Unknown text target: "${params.target}".`, {
          pluginId: PLUGIN_ID,
        });
      }
      const { lines } = await loadTextDocument(context);
      return readFilteredLines(lines, params, PLUGIN_ID, "text");
    } catch (error) {
      mapError(error);
    }
  },
};

export default codeExtractor;
