import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";
import { zipSync } from "fflate";

import { pixelmatorPxdViewer } from "./index";

const contexts: ViewerTestContext[] = [];
const canvasContext = {
  setTransform: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn(),
};

function pxdFile(metadata = "SQLite format 3\0metadata") {
  const bytes = zipSync({
    "metadata.info": new TextEncoder().encode(metadata),
    "QuickLook/Thumbnail.webp": new Uint8Array([0x52, 0x49, 0x46, 0x46]),
  }, { level: 0 });
  return new File([bytes.buffer as ArrayBuffer], "design.pxd");
}

function context(file: File) {
  const result = createViewerTestContext(file);
  contexts.push(result);
  return result;
}

beforeEach(() => {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 320, height: 180, close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  for (const item of contexts.splice(0)) item.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Pixelmator PXD viewer protocol compliance", () => {
  it("extracts the flattened preview and cleans up idempotently", async () => {
    const test = context(pxdFile());
    const controller = await pixelmatorPxdViewer.open(test.context);

    expect(test.container.querySelector(".anyfile-pixelmator-pxd-viewer__canvas")).toBeInstanceOf(HTMLCanvasElement);
    expect(test.container.textContent).toContain("PXD · 扁平化 Quick Look 预览 · WEBP · 320 × 180");
    expect(test.progress.at(-1)?.stage).toBe("ready");
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
  });

  it("rejects a ZIP with non-SQLite metadata", async () => {
    const test = context(pxdFile("not sqlite"));

    await expect(pixelmatorPxdViewer.open(test.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(test.container.childElementCount).toBe(0);
  });

  it("disposes the active viewer when opening is aborted", async () => {
    const test = context(pxdFile());
    await pixelmatorPxdViewer.open(test.context);

    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
  });

  it("opens a PXD whose central directory is between 1 MiB and 2 MiB", async () => {
    const entries: Record<string, Uint8Array> = {
      "metadata.info": new TextEncoder().encode("SQLite format 3\0metadata"),
      "QuickLook/Thumbnail.webp": new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    };
    const empty = new Uint8Array(0);
    const pad = "a".repeat(760);
    for (let i = 0; i < 1500; i += 1) {
      entries[`layers/${pad}-${i}.dat`] = empty;
    }
    const bytes = zipSync(entries, { level: 0 });
    const test = context(new File([bytes.buffer as ArrayBuffer], "large-dir.pxd"));
    const controller = await pixelmatorPxdViewer.open(test.context);

    expect(test.container.querySelector(".anyfile-pixelmator-pxd-viewer__canvas")).toBeInstanceOf(HTMLCanvasElement);
    await controller.dispose();
  });

  it("rejects a PXD whose central directory exceeds 2 MiB with resource-limit", async () => {
    const size = 2 * 1024 * 1024 + 1024;
    const payload = new Uint8Array(size);
    const eocd = new DataView(payload.buffer, size - 22, 22);
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, 1, true);
    eocd.setUint16(10, 1, true);
    eocd.setUint32(12, 2 * 1024 * 1024 + 1, true);
    eocd.setUint32(16, 30, true);

    const test = context(new File([payload], "huge-dir.pxd"));
    await expect(pixelmatorPxdViewer.open(test.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(test.container.childElementCount).toBe(0);
  });
});
