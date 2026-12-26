import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertReadsWithin, createTrackedFile, createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { coreldrawViewer } from "./index";
import { probeCorelDraw } from "./probe";
import { INPUT_LIMIT } from "./types";

const RIFF_CDR = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x43, 0x44, 0x52, 0x44, 0x76, 0x72, 0x73, 0x6e,
]);
const RIFF_CMX = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x43, 0x4d, 0x58, 0x31, 0x63, 0x6f, 0x6e, 0x74,
]);
const WALDO_CDR = new Uint8Array([0x57, 0x4c, 0x01, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
// Minimal valid ZIP local file header for `hello.txt` (not a CorelDRAW archive)
const PLAIN_ZIP = new Uint8Array([
  0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00,
  0x68, 0x65, 0x6c, 0x6c, 0x6f, 0x2e, 0x74, 0x78, 0x74,
]);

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
              : { type: "opened", pages: 2, format: "cdr", metadata: {} },
        } as MessageEvent);
      } else {
        this.onmessage?.({
          data: {
            type: "page",
            index: data.index ?? 0,
            svg: `<svg xmlns="http://www.w3.org/2000/svg" width="8.27in" height="11.69in"><path d="M0 0 L10 10"/><text>Page ${(data.index ?? 0) + 1}</text></svg>`,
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
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:coreldraw-test");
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

  const test = createViewerTestContext(new File([RIFF_CDR], "poster.cdr"));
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

describe("CorelDRAW plugin lifecycle", () => {
  it("probes bounded RIFF, ZIP, Waldo and CMX headers and rejects non-CDR files", async () => {
    const signal = new AbortController().signal;

    const riffTracked = createTrackedFile(RIFF_CDR, "LOGO.CDR");
    expect(await probeCorelDraw({ file: riffTracked.file, signal })).toBe(4);
    assertReadsWithin(riffTracked.reads, [{ start: 0, end: 32 }]);

    const cmxTracked = createTrackedFile(RIFF_CMX, "clipart.cmx");
    expect(await probeCorelDraw({ file: cmxTracked.file, signal })).toBe(4);
    assertReadsWithin(cmxTracked.reads, [{ start: 0, end: 32 }]);

    const zipBytes = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/fdo65220-2.cdr")));
    const zipTracked = createTrackedFile(zipBytes, "fdo65220-2.cdr");
    expect(await probeCorelDraw({ file: zipTracked.file, signal })).toBe(4);
    assertReadsWithin(zipTracked.reads, [{ start: 0, end: 64 * 1024 }]);

    expect(await probeCorelDraw({ file: new File([RIFF_CDR], "template.cdt"), signal })).toBe(4);
    expect(await probeCorelDraw({ file: new File([WALDO_CDR], "legacy.cdr"), signal })).toBe(3);
    expect(await probeCorelDraw({ file: new File([WALDO_CDR], "notes.txt"), signal })).toBe(0);

    // Reject disguised plain ZIP, macOS .cdr disk image bytes, and arbitrary text
    expect(await probeCorelDraw({ file: new File([PLAIN_ZIP], "fake.cdr"), signal })).toBe(0);
    expect(await probeCorelDraw({ file: new File([new Uint8Array(64)], "macos-disc.cdr"), signal })).toBe(0);
    expect(await probeCorelDraw({ file: new File(["not a coreldraw file"], "bad.cdr"), signal })).toBe(0);

    const abort = new AbortController();
    abort.abort();
    await expect(probeCorelDraw({ file: new File([RIFF_CDR], "x.cdr"), signal: abort.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("opens drawing, renders paged viewport, captures target page PNG and disposes cleanly", async () => {
    const { test, context, container } = setup();
    const sibling = document.createElement("span");
    container.append(sibling);

    const controller = await coreldrawViewer.open(context);
    expectPreviewReported(test, ["static"]);
    expect(container.querySelector(".anyfile-coreldraw-viewer")).not.toBeNull();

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
    await expect(coreldrawViewer.open({ ...context, file: new File([], "empty.cdr") })).rejects.toMatchObject({
      code: "invalid-file",
    });
    await expect(
      coreldrawViewer.open({ ...context, file: new File([PLAIN_ZIP], "disguised.cdr") }),
    ).rejects.toMatchObject({ code: "invalid-file" });
    const huge = new File([RIFF_CDR], "huge.cdr");
    Object.defineProperty(huge, "size", { value: INPUT_LIMIT + 1 });
    await expect(coreldrawViewer.open({ ...context, file: huge })).rejects.toMatchObject({ code: "resource-limit" });
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it("cleans up on parser error and opening cancellation", async () => {
    const s1 = setup();
    FakeWorker.mode = "invalid";
    await expect(coreldrawViewer.open(s1.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(s1.container.children).toHaveLength(0);
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1);

    const s2 = setup();
    FakeWorker.mode = "pending";
    const promise = coreldrawViewer.open(s2.context);
    const rejected = expect(promise).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    s2.test.abortController.abort();
    await rejected;
    expect(s2.container.children).toHaveLength(0);
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1);
  });
});
