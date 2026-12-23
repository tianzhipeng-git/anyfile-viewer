import { Decompress as ZstdDecompress } from "fzstd";
import { ViewerError, abortError } from "@anyfile/viewer-protocol";

/**
 * Streaming Zstandard decompressor wrapped as a pull-based ReadableStream.
 * Enforces `maximumBytes` synchronously inside `ondata` so a single compressed
 * input chunk cannot expand past the safety cap.
 */
export function createZstdStream(
  file: File,
  maximumBytes: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  let sourceReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let produced = 0;
  let finished = false;
  const pending: Uint8Array[] = [];

  const decompressor = new ZstdDecompress((chunk, final) => {
    if (chunk.byteLength > 0) {
      produced += chunk.byteLength;
      if (produced > maximumBytes) {
        throw new ViewerError("resource-limit", "压缩 TAR 的实际解压输出超过安全上限。");
      }
      pending.push(chunk.slice());
    }
    if (final) finished = true;
  });

  function mapZstdError(error: unknown): Error {
    if (error instanceof ViewerError) return error;
    if (error instanceof DOMException && error.name === "AbortError") return error;
    const code = typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (code === 1) {
      return new ViewerError("resource-limit", "Zstandard 帧窗口大小超过安全上限。");
    }
    return new ViewerError("invalid-file", "Zstandard 数据流损坏或不受支持。");
  }

  return new ReadableStream<Uint8Array>({
    start() {
      sourceReader = file.stream().getReader();
    },
    async pull(controller) {
      try {
        while (pending.length === 0 && !finished) {
          if (signal.aborted) throw abortError();
          const { done, value } = await sourceReader!.read();
          if (signal.aborted) throw abortError();
          if (done) {
            decompressor.push(new Uint8Array(0), true);
            finished = true;
            break;
          }
          if (value.byteLength > 0) {
            decompressor.push(value, false);
          }
        }
        if (pending.length > 0) {
          controller.enqueue(pending.shift()!);
          return;
        }
        controller.close();
      } catch (error) {
        await sourceReader?.cancel().catch(() => undefined);
        controller.error(mapZstdError(error));
      }
    },
    async cancel() {
      await sourceReader?.cancel().catch(() => undefined);
    },
  });
}
