import { ViewerError, abortError } from "@anyfile/viewer-protocol";

function createBitmapAbortably(factory: () => Promise<ImageBitmap>, signal: AbortSignal) {
  if (signal.aborted) return Promise.reject(abortError());
  const task = factory();
  return new Promise<ImageBitmap>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(abortError());
      void task.then((bitmap) => bitmap.close(), () => undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void task.then((bitmap) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(bitmap);
    }, (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
  });
}

export async function decodeDualFisheyePhoto(
  file: File,
  lensSize: number,
  signal: AbortSignal,
  invalidMessage: string,
  unsupportedMessage: string,
) {
  if (typeof createImageBitmap !== "function") {
    throw new ViewerError("unsupported-environment", unsupportedMessage);
  }
  const blob = file.slice(0, file.size, "image/jpeg");
  let image: ImageBitmap;
  try {
    image = await createBitmapAbortably(() => createImageBitmap(blob), signal);
  } catch (error) {
    if (signal.aborted) throw abortError();
    throw new ViewerError("invalid-file", invalidMessage, { cause: error });
  }
  if (signal.aborted) {
    image.close();
    throw abortError();
  }
  if (image.width !== lensSize * 2 || image.height !== lensSize) {
    image.close();
    throw new ViewerError("invalid-file", invalidMessage);
  }
  try {
    let first: ImageBitmap | undefined;
    try {
      first = await createBitmapAbortably(() => createImageBitmap(image, 0, 0, lensSize, lensSize), signal);
      const second = await createBitmapAbortably(() => createImageBitmap(image, lensSize, 0, lensSize, lensSize), signal);
      return [first, second] as const;
    } catch (error) {
      first?.close();
      throw error;
    }
  } finally {
    image.close();
  }
}

export async function decodeEquirectangularPhoto(
  file: File,
  maximumWidth: number,
  signal: AbortSignal,
  invalidMessage: string,
  unsupportedMessage: string,
) {
  if (typeof createImageBitmap !== "function") {
    throw new ViewerError("unsupported-environment", unsupportedMessage);
  }
  const resizeWidth = Math.max(2, Math.floor(Math.min(8192, maximumWidth) / 2) * 2);
  let image: ImageBitmap;
  try {
    image = await createBitmapAbortably(() => createImageBitmap(
      file.slice(0, file.size, "image/jpeg"),
      { resizeWidth, resizeHeight: resizeWidth / 2, resizeQuality: "high" },
    ), signal);
  } catch (error) {
    if (signal.aborted) throw abortError();
    throw new ViewerError("invalid-file", invalidMessage, { cause: error });
  }
  if (signal.aborted) {
    image.close();
    throw abortError();
  }
  if (image.width !== resizeWidth || image.height !== resizeWidth / 2) {
    image.close();
    throw new ViewerError("invalid-file", invalidMessage);
  }
  return image;
}
