import { createViewerTestContext } from "@anyfile/viewer-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { photoshopViewer } from "./index";
import type { PhotoshopWorkerRequest, PhotoshopWorkerResponse } from "./types";

function psdFile() {
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  bytes.set([0x38, 0x42, 0x50, 0x53]);
  view.setUint16(4, 1);
  view.setUint16(12, 4);
  view.setUint32(14, 1);
  view.setUint32(18, 2);
  view.setUint16(22, 8);
  view.setUint16(24, 3);
  return new File([bytes], "artwork.psd");
}

class MockWorker extends EventTarget {
  static pending = false;
  static instances: MockWorker[] = [];
  terminated = false;

  constructor() {
    super();
    MockWorker.instances.push(this);
  }

  postMessage(request: PhotoshopWorkerRequest) {
    if (MockWorker.pending) return;
    queueMicrotask(() => {
      if (this.terminated) return;
      const response: PhotoshopWorkerResponse = {
        type: "decoded",
        id: request.id,
        info: { width: 2, height: 1, depth: 8, colorMode: "RGB", layerCount: 2, visibleLayerCount: 1 },
        rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
        layers: [
          {
            name: "Background", depth: 0, visible: true, isGroup: false, opacity: 1, blendMode: "normal",
            left: 0, top: 0, right: 2, bottom: 1,
          },
          {
            name: "Title", depth: 0, visible: false, isGroup: false, opacity: 0.5, blendMode: "multiply",
            left: 0, top: 0, right: 2, bottom: 1, text: "Hello",
          },
        ],
      };
      this.dispatchEvent(new MessageEvent("message", { data: response }));
    });
  }

  terminate() { this.terminated = true; }
}

const canvasContext = {
  setTransform: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn(),
};

beforeEach(() => {
  MockWorker.pending = false;
  MockWorker.instances = [];
  vi.stubGlobal("Worker", MockWorker);
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 2, height: 1, close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Photoshop viewer protocol compliance", () => {
  it("renders the composite and disposes owned resources idempotently", async () => {
    const test = createViewerTestContext(psdFile());
    const reportPreview = vi.fn();
    const controller = await photoshopViewer.open({ ...test.context, reportPreview });
    expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "static" });

    expect(test.container.querySelector(".anyfile-photoshop-viewer__canvas")).toBeInstanceOf(HTMLCanvasElement);
    expect(test.container.textContent).toContain("2 图层");
    expect(test.container.querySelector(".anyfile-photoshop-viewer__layers-title")?.textContent).toBe("图层结构");
    const rows = [...test.container.querySelectorAll<HTMLElement>(".anyfile-photoshop-viewer__row")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Background");
    expect(rows[0]?.dataset.hidden).toBe("false");
    expect(rows[1]?.textContent).toContain("Title");
    expect(rows[1]?.dataset.hidden).toBe("true");
    expect(rows[1]?.querySelector(".anyfile-photoshop-viewer__layer-meta")?.textContent).toBe("50% · multiply");
    expect(rows[1]?.querySelector(".anyfile-photoshop-viewer__vis")?.getAttribute("aria-label")).toBe("隐藏");
    expect(rows[1]?.title).toContain("Hello");
    expect(test.progress.at(-1)?.stage).toBe("ready");
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expect(MockWorker.instances[0].terminated).toBe(true);
    test.cleanup();
  });

  it("cancels an unfinished Worker decode without leaving DOM", async () => {
    MockWorker.pending = true;
    const test = createViewerTestContext(psdFile());
    const opening = photoshopViewer.open(test.context);
    await vi.waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    test.abortController.abort();

    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(test.container.childElementCount).toBe(0);
    expect(MockWorker.instances[0].terminated).toBe(true);
    test.cleanup();
  });

  it("accepts >256 MiB PSB files and renders downscaled preview metadata when provided", async () => {
    const bytes = new Uint8Array(26);
    const view = new DataView(bytes.buffer);
    bytes.set([0x38, 0x42, 0x50, 0x53]);
    view.setUint16(4, 2); // PSB
    view.setUint16(12, 3);
    view.setUint32(14, 12_000);
    view.setUint32(18, 16_000);
    view.setUint16(22, 8);
    view.setUint16(24, 3);
    const largePsb = new File([bytes], "huge-banner.psb");
    Object.defineProperty(largePsb, "size", { value: 1500 * 1024 * 1024 });

    const origPostMessage = MockWorker.prototype.postMessage;
    MockWorker.prototype.postMessage = function (request: PhotoshopWorkerRequest) {
      queueMicrotask(() => {
        if (this.terminated) return;
        const response: PhotoshopWorkerResponse = {
          type: "decoded",
          id: request.id,
          info: {
            width: 16_000,
            height: 12_000,
            previewWidth: 2,
            previewHeight: 1,
            depth: 8,
            colorMode: "RGB",
            layerCount: 12,
            visibleLayerCount: 10,
          },
          rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
          layers: [{ name: "Banner", depth: 0, visible: true, isGroup: false, opacity: 1, blendMode: "normal" }],
        };
        this.dispatchEvent(new MessageEvent("message", { data: response }));
      });
    };

    try {
      const test = createViewerTestContext(largePsb);
      const controller = await photoshopViewer.open(test.context);
      expect(test.container.textContent).toContain("16000 × 12000");
      expect(test.container.textContent).toContain("预览 2 × 1");
      expect(test.container.querySelector(".anyfile-photoshop-viewer__layer-meta")?.textContent).toBe("100% · normal");
      expect(test.container.textContent).toContain("Banner");
      await controller.dispose();
      test.cleanup();
    } finally {
      MockWorker.prototype.postMessage = origPostMessage;
    }
  });

  it("shows a flattened notice when the document has no individual layers", async () => {
    const origPostMessage = MockWorker.prototype.postMessage;
    MockWorker.prototype.postMessage = function (request: PhotoshopWorkerRequest) {
      queueMicrotask(() => {
        if (this.terminated) return;
        const response: PhotoshopWorkerResponse = {
          type: "decoded",
          id: request.id,
          info: { width: 2, height: 1, depth: 8, colorMode: "RGB", layerCount: 0, visibleLayerCount: 0 },
          rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]),
          layers: [],
        };
        this.dispatchEvent(new MessageEvent("message", { data: response }));
      });
    };

    try {
      const test = createViewerTestContext(psdFile());
      const controller = await photoshopViewer.open(test.context);
      expect(test.container.querySelectorAll(".anyfile-photoshop-viewer__row")).toHaveLength(0);
      expect(test.container.querySelector(".anyfile-photoshop-viewer__empty")?.textContent).toBe("无单独图层（已拼合）");
      await controller.dispose();
      test.cleanup();
    } finally {
      MockWorker.prototype.postMessage = origPostMessage;
    }
  });
});
