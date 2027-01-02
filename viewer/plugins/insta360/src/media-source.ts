import { abortError } from "@anyfile/viewer-protocol";

export const DEFAULT_FIRST_FRAME_TIMEOUT_MS = 20_000;

export class MediaLoadError extends Error {
  constructor(readonly mediaCode: number) {
    super(`HTMLMediaElement failed with code ${mediaCode}.`);
  }
}

export class MediaTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Timed out waiting for first video frame after ${timeoutMs} ms.`);
  }
}

export function waitForFirstFrame(
  video: HTMLVideoElement,
  signal: AbortSignal,
  timeoutMs = DEFAULT_FIRST_FRAME_TIMEOUT_MS,
) {
  if (signal.aborted) return Promise.reject(abortError());
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      video.removeEventListener("loadeddata", loaded);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
    };
    const loaded = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new MediaLoadError(video.error?.code ?? 0)); };
    const aborted = () => { cleanup(); reject(abortError()); };
    video.addEventListener("loadeddata", loaded, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", aborted, { once: true });
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => {
        cleanup();
        reject(new MediaTimeoutError(timeoutMs));
      }, timeoutMs);
    }
  });
}
