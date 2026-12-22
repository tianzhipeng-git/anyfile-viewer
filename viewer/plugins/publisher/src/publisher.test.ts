import { assertReadsWithin, createTrackedFile, createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publisherViewer } from "./index";
import { probePublisher } from "./probe";
import { INPUT_LIMIT } from "./types";

const OLE2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);

class FakeWorker {
  static instances: FakeWorker[] = [];
  static mode: "success" | "invalid" | "pending" = "success";
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();

  constructor() {
    FakeWorker.instances.push(this);
  }

  postMessage(data: { type: string; index?: number }) {
    if (FakeWorker.mode === "pending" && data.type === "open") return;
    queueMicrotask(() => {
      if (data.type === "init") {
        this.onmessage?.({ data: { type: "ready" } } as MessageEvent);
      } else if (data.type === "open") {
        this.onmessage?.({
          data:
            FakeWorker.mode === "invalid"
              ? { type: "error", code: "invalid-file" }
              : { type: "opened", pages: 2, metadata: { "dc:title": "Flyer" } },
        } as MessageEvent);
      } else {
        this.onmessage?.({
          data: {
            type: "page",
            svg: `<svg xmlns="http://www.w3.org/2000/svg" width="8.5in" height="11in"><text>Page ${(data.index ?? 0) + 1}</text></svg>`,
          },
        } as MessageEvent);
      }
    });
  }
}

function setup() {
  FakeWorker.instances = [];
  FakeWorker.mode = "success";
  vi.stubGlobal("Worker", FakeWorker);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:publisher-test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (this: HTMLImageElement) {
    queueMicrotask(() => this.dispatchEvent(new Event("load")));
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
    cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
  });

  const test = createViewerTestContext(new File([OLE2], "newsletter.pub"));
  return {
    test,
    container: test.container,
    context: test.context,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Publisher plugin lifecycle", () => {
  it("probes bounded OLE2 header only and rejects SSH .pub keys", async () => {
    const signal = new AbortController().signal;
    const tracked = createTrackedFile(OLE2, "FLYER.PUB");
    expect(await probePublisher({ file: tracked.file, signal })).toBe(3);
    assertReadsWithin(tracked.reads, [{ start: 0, end: 8 }]);

    expect(await probePublisher({ file: new File(["ssh-ed25519 AAAA test"], "id_ed25519.pub"), signal })).toBe(0);
    expect(await probePublisher({ file: new File([OLE2], "wrong.doc"), signal })).toBe(0);

    const abort = new AbortController();
    abort.abort();
    await expect(probePublisher({ file: new File([OLE2], "x.pub"), signal: abort.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("opens publication, renders paged viewport, captures target page PNG and disposes cleanly", async () => {
    const { test, context, container } = setup();
    const sibling = document.createElement("span");
    container.append(sibling);

    const controller = await publisherViewer.open(context);
    expectPreviewReported(test, ["static"]);
    expect(container.querySelector(".anyfile-publisher-viewer")).not.toBeNull();

    const png = await controller.captureImage!({ target: "page:2", maxDimension: 800 });
    expect(png.type).toBe("image/png");
    await expect(controller.captureImage!({ target: "page:9", maxDimension: 800 })).rejects.toMatchObject({
      code: "target-not-found",
    });

    await controller.dispose();
    await controller.dispose();
    expect(container.children).toHaveLength(1);
    expect(container.firstChild).toBe(sibling);
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  it("rejects empty, corrupt and oversized input before creating a Worker", async () => {
    const { context } = setup();
    await expect(publisherViewer.open({ ...context, file: new File([], "empty.pub") })).rejects.toMatchObject({
      code: "invalid-file",
    });
    await expect(
      publisherViewer.open({ ...context, file: new File(["ssh-rsa AAAA"], "key.pub") }),
    ).rejects.toMatchObject({ code: "invalid-file" });
    const huge = new File([OLE2], "huge.pub");
    Object.defineProperty(huge, "size", { value: INPUT_LIMIT + 1 });
    await expect(publisherViewer.open({ ...context, file: huge })).rejects.toMatchObject({ code: "resource-limit" });
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it("cleans up on parser error and opening cancellation", async () => {
    const s1 = setup();
    FakeWorker.mode = "invalid";
    await expect(publisherViewer.open(s1.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(s1.container.children).toHaveLength(0);
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1);

    const s2 = setup();
    FakeWorker.mode = "pending";
    const promise = publisherViewer.open(s2.context);
    const rejected = expect(promise).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    s2.test.abortController.abort();
    await rejected;
    expect(s2.container.children).toHaveLength(0);
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1);
  });
});
