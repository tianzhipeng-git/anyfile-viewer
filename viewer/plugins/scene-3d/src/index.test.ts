import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import { createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";
import { scene3dViewer } from "./index";
import { parseSplatBytes, parseSpzBlob } from "./splat-parser";
import { parseUsdBytes } from "./usd-parser";

const mockDispose = vi.fn();
const mockCaptureImage = vi.fn(async () => new Blob(["png"], { type: "image/png" }));

vi.mock("@anyfile/rendering-3d", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anyfile/rendering-3d")>();
  return {
    ...actual,
    create3dViewer: vi.fn((container: HTMLElement, _doc: unknown, _locale: string, _title: string, onFirstRender?: () => void) => {
      const root = document.createElement("div");
      root.dataset.testid = "mock-3d-viewer";
      container.append(root);
      onFirstRender?.();
      return {
        root,
        captureImage: mockCaptureImage,
        refresh: vi.fn(),
        dispose: () => {
          mockDispose();
          root.remove();
        },
      };
    }),
  };
});

class MockWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  terminated = false;

  postMessage(payload: { file: File }) {
    void (async () => {
      try {
        const file = payload.file;
        const lower = file.name.toLowerCase();
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (this.terminated) return;
        if (lower.endsWith(".spz")) {
          const cloud = await parseSpzBlob(file, new AbortController().signal);
          if (!this.terminated) this.onmessage?.({ data: { result: { type: "splat", cloud } } } as MessageEvent);
        } else if (lower.endsWith(".splat")) {
          const cloud = parseSplatBytes(bytes);
          if (!this.terminated) this.onmessage?.({ data: { result: { type: "splat", cloud } } } as MessageEvent);
        } else {
          const scene = parseUsdBytes(bytes, file.name, { includeTextures: false });
          if (!this.terminated) this.onmessage?.({ data: { result: { type: "usd", scene } } } as MessageEvent);
        }
      } catch (error) {
        if (this.terminated) return;
        const err = error instanceof ViewerError
          ? { code: error.code, message: error.message }
          : { code: "invalid-file", message: String(error) };
        this.onmessage?.({ data: { error: err } } as MessageEvent);
      }
    })();
  }

  terminate() {
    this.terminated = true;
  }
}

function loadExampleFile(name: string): File {
  const buf = readFileSync(`examples/${name}`);
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return new File([out], name);
}

describe("scene3dViewer plugin lifecycle", () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    mockDispose.mockClear();
    mockCaptureImage.mockClear();
    (globalThis as unknown as { Worker: typeof MockWorker }).Worker = MockWorker;
  });

  afterEach(() => {
    (globalThis as unknown as { Worker: typeof Worker }).Worker = originalWorker;
  });

  it("opens USDZ and SPZ files, reports preview once, captures image, and disposes cleanly", async () => {
    for (const sample of ["prism-scene.usdz", "color-cloud.spz"]) {
      const test = createViewerTestContext(loadExampleFile(sample));
      const handle = await scene3dViewer.open(test.context);
      expectPreviewReported(test, ["static"]);
      expect(test.container.querySelector("[data-testid='mock-3d-viewer']")).not.toBeNull();

      const png = await handle.captureImage?.({ maxDimension: 512 });
      expect(png?.type).toBe("image/png");

      await handle.dispose();
      await handle.dispose(); // idempotent
      expect(test.container.childElementCount).toBe(0);
    }
  });

  it("rejects immediately when aborted before open and cleans up on corrupt input", async () => {
    const aborted = createViewerTestContext(loadExampleFile("cube-scene.usda"));
    aborted.abortController.abort();
    await expect(scene3dViewer.open(aborted.context)).rejects.toThrow();
    expect(aborted.container.childElementCount).toBe(0);

    const corrupt = createViewerTestContext(new File([new Uint8Array([1, 2, 3, 4])], "corrupt.usdz"));
    await expect(scene3dViewer.open(corrupt.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(corrupt.container.childElementCount).toBe(0);
  });
});
