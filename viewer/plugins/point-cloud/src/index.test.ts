import { afterEach, describe, expect, it, vi } from "vitest";
import { ViewerError, type OpenViewerContext } from "@anyfile/viewer-protocol";
import { pointCloudViewer } from "./index";

const viewerHooks = vi.hoisted(() => ({
  onFirstRender: undefined as (() => void) | undefined,
  captureImage: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@anyfile/rendering-3d", async (original) => {
  const actual = await original<typeof import("@anyfile/rendering-3d")>();
  return {
    ...actual,
    create3dViewer(
      container: HTMLElement,
      document: Parameters<typeof actual.create3dViewer>[1],
      _locale: Parameters<typeof actual.create3dViewer>[2],
      _title: Parameters<typeof actual.create3dViewer>[3],
      onFirstRender?: () => void,
    ) {
      actual.inspectObject(document.root);
      viewerHooks.onFirstRender = onFirstRender;
      const root = window.document.createElement("div");
      root.append(window.document.createElement("canvas"));
      container.append(root);
      return {
        root,
        captureImage: viewerHooks.captureImage,
        refresh: viewerHooks.refresh,
        dispose() {
          actual.disposeObject(document.root);
          root.remove();
        },
      };
    },
  };
});

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
}

function contextFor(name = "sample.xyz") {
  vi.stubGlobal("Worker", TestWorker);
  const container = document.createElement("div");
  document.body.append(container);
  const abortController = new AbortController();
  const context: OpenViewerContext = {
    container,
    file: new File(["0 0 0\n1 1 1\n"], name),
    signal: abortController.signal,
    locale: "en",
    reportProgress: () => {},
  };
  return { context, abortController, container };
}

afterEach(() => {
  document.body.replaceChildren();
  TestWorker.instances = [];
  viewerHooks.onFirstRender = undefined;
  viewerHooks.captureImage.mockReset();
  viewerHooks.refresh.mockReset();
  vi.unstubAllGlobals();
});

describe("point-cloud viewer", () => {
  it("waits for full stream completion before reportPreview and captureImage", async () => {
    const test = contextFor();
    const preview = vi.fn();
    viewerHooks.captureImage.mockResolvedValue(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }));

    const opening = pointCloudViewer.open({ ...test.context, reportPreview: preview });
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    const worker = TestWorker.instances[0]!;

    // First chunk (not done yet)
    worker.onmessage!({
      data: { positions: new Float32Array([0, 0, 0, 1, 0, 0]), origin: [0, 0, 0], count: 2, done: false },
    });
    const controller = await opening;
    viewerHooks.onFirstRender?.();
    expect(preview).not.toHaveBeenCalled();

    // captureImage started while streaming must wait for done: true
    let captureSettled = false;
    const capturePromise = controller.captureImage!({ maxDimension: 256 }).then((blob) => {
      captureSettled = true;
      return blob;
    });
    await Promise.resolve();
    expect(captureSettled).toBe(false);
    expect(viewerHooks.captureImage).not.toHaveBeenCalled();

    // Final chunk arrives
    worker.onmessage!({
      data: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), origin: [0, 0, 0], count: 3, done: true },
    });
    const blob = await capturePromise;
    expect(blob.type).toBe("image/png");
    expect(viewerHooks.refresh).toHaveBeenCalledOnce();
    expect(viewerHooks.captureImage).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledWith({ outcome: "success", kind: "static" });
    expect(worker.terminate).toHaveBeenCalledOnce();

    await controller.dispose();
  });

  it("aborts a waiting captureImage when its signal aborts, and rejects on dispose", async () => {
    const test = contextFor();
    const opening = pointCloudViewer.open(test.context);
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    TestWorker.instances[0]!.onmessage!({
      data: { positions: new Float32Array([0, 0, 0, 1, 1, 1]), origin: [0, 0, 0], count: 2, done: false },
    });
    const controller = await opening;

    const ac = new AbortController();
    const waiting = controller.captureImage!({ maxDimension: 128, signal: ac.signal });
    ac.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });

    const waitingDispose = controller.captureImage!({ maxDimension: 128 });
    await controller.dispose();
    await expect(waitingDispose).rejects.toBeInstanceOf(ViewerError);
  });

  it("auto-selects RGB or intensity coloring and lets the user switch color modes", async () => {
    const test = contextFor("colored.pcd");
    const opening = pointCloudViewer.open(test.context);
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    TestWorker.instances[0]!.onmessage!({
      data: {
        positions: new Float32Array([0, 0, 0, 1, 0, 2]),
        colors: new Float32Array([1, 0, 0, 0, 1, 0]),
        intensities: new Float32Array([10, 90]),
        intensityRange: [10, 90],
        origin: [0, 0, 0],
        count: 2,
        done: true,
      },
    });
    const controller = await opening;
    const select = test.container.querySelector("select");
    expect(select).not.toBeNull();
    expect(Array.from(select!.options).map((o) => o.value)).toEqual(["rgb", "intensity", "elevation", "solid"]);
    expect(select!.value).toBe("rgb");

    select!.value = "intensity";
    select!.dispatchEvent(new Event("change"));
    expect(viewerHooks.refresh).toHaveBeenCalledTimes(1);

    select!.value = "elevation";
    select!.dispatchEvent(new Event("change"));
    expect(viewerHooks.refresh).toHaveBeenCalledTimes(2);

    select!.value = "solid";
    select!.dispatchEvent(new Event("change"));
    expect(viewerHooks.refresh).toHaveBeenCalledTimes(3);

    await controller.dispose();
  });
});
