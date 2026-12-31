import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AgentError, ViewerError, validateManifest } from "@anyfile/viewer-protocol";
import {
  createDeferredFile,
  createViewerTestContext,
  type ViewerTestContext,
} from "@anyfile/viewer-test";

const { destroyMock, openMock, zipLimits } = vi.hoisted(() => ({
  destroyMock: vi.fn(),
  openMock: vi.fn(),
  zipLimits: { maxEntries: 4000 },
}));

vi.mock("@aiden0z/pptx-renderer", () => ({
  PptxViewer: class {
    static open = openMock;
  },
  RECOMMENDED_ZIP_LIMITS: zipLimits,
}));

import { powerpointViewer } from "./index";
import { powerpointManifest } from "./manifest";

const activeContexts: ViewerTestContext[] = [];

function testContext(file: File) {
  const result = createViewerTestContext(file);
  activeContexts.push(result);
  return result;
}

function validPptx() {
  return new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], "slides.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

beforeEach(() => {
  destroyMock.mockReset();
  openMock.mockReset();
  openMock.mockImplementation(async (_bytes, host: HTMLElement) => {
    const slide = document.createElement("div");
    slide.textContent = "Rendered slide";
    host.append(slide);
    return { destroy: destroyMock };
  });
});

afterEach(() => {
  for (const context of activeContexts.splice(0)) context.cleanup();
});

describe("PowerPoint viewer protocol compliance", () => {
  it("publishes a valid PPTX manifest", () => {
    expect(() => validateManifest(powerpointManifest)).not.toThrow();
    expect(powerpointManifest.formats.flatMap((format) => format.extensions)).toEqual([".pptx", ".ppsx"]);
  });

  it("renders locally with lazy, windowed options and disposes repeatedly", async () => {
    const file = validPptx();
    const directRead = vi.spyOn(file, "arrayBuffer");
    const fetchRequest = vi.spyOn(globalThis, "fetch");
    const context = testContext(file);
    const controller = await powerpointViewer.open(context.context);

    expect(context.container.textContent).toContain("Rendered slide");
    expect(context.progress.at(-1)?.stage).toBe("ready");
    expect(context.outside.dataset.viewerTestOutside).toBe("untouched");
    expect(directRead).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(openMock).toHaveBeenCalledWith(
      file,
      expect.any(HTMLElement),
      expect.objectContaining({
        lazyMedia: true,
        lazySlides: true,
        listOptions: expect.objectContaining({ windowed: true }),
        pdfjs: false,
        signal: context.abortController.signal,
        zipLimits,
      }),
    );

    await controller.dispose();
    await controller.dispose();
    expect(destroyMock).toHaveBeenCalledOnce();
    expect(context.container.childElementCount).toBe(0);
  });

  it("rejects invalid PPTX signatures without invoking the renderer", async () => {
    const context = testContext(new File(["not a zip"], "broken.pptx"));

    await expect(powerpointViewer.open(context.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(openMock).not.toHaveBeenCalled();
    expect(context.container.childElementCount).toBe(0);
  });

  it("honors cancellation while reading", async () => {
    const deferred = createDeferredFile("delayed.pptx", 20);
    const context = testContext(deferred.file);
    const opening = powerpointViewer.open(context.context);

    context.abortController.abort();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(deferred.wasCancelled()).toBe(true);
    expect(context.container.childElementCount).toBe(0);
  });

  it("destroys an active presentation when aborted", async () => {
    const context = testContext(validPptx());
    const controller = await powerpointViewer.open(context.context);

    context.abortController.abort();
    expect(destroyMock).toHaveBeenCalledOnce();
    expect(context.container.childElementCount).toBe(0);
    await controller.dispose();
    expect(destroyMock).toHaveBeenCalledOnce();
  });

  it("shows speaker notes and comments below their slides and keeps them after a re-render", async () => {
    const listeners = new Map<string, () => void>();
    const mountSlides = (host: HTMLElement) => {
      host.replaceChildren();
      for (let index = 0; index < 3; index += 1) {
        const item = document.createElement("div");
        item.dataset.slideIndex = String(index);
        const wrapper = document.createElement("div");
        wrapper.style.width = "960px";
        wrapper.style.height = "540px";
        const slide = document.createElement("div");
        slide.textContent = `Rendered slide ${index + 1}`;
        wrapper.append(slide);
        item.append(wrapper);
        host.append(item);
      }
    };
    openMock.mockImplementation(async (_bytes, host: HTMLElement) => {
      mountSlides(host);
      return {
        destroy: destroyMock,
        addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
        removeEventListener: vi.fn(),
      };
    });
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/demo.pptx")));
    const context = testContext(new File([bytes], "demo.pptx"));
    const controller = await powerpointViewer.open(context.context);

    await vi.waitFor(() => {
      expect(context.container.textContent).toContain("Walk through the latency reduction numbers in detail.");
    });
    const items = context.container.querySelectorAll<HTMLElement>("[data-slide-index]");
    expect(items[0]!.textContent).toContain("演讲者备注");
    expect(items[0]!.textContent).toContain("Welcome everyone to the Q4 product review.");
    expect(items[1]!.textContent).toContain("Walk through the latency reduction numbers in detail.");
    expect(items[1]!.querySelector<HTMLElement>(".anyfile-powerpoint-viewer__annotations")!.style.width).toBe("960px");
    expect(items[2]!.textContent).toContain("批注");
    expect(items[2]!.textContent).toContain("Alice Reviewer, 2026-01-16T10:15:00.000: ");
    expect(items[2]!.textContent).toContain("Please highlight the 125ms latency target during Q&A.");

    mountSlides(context.container.querySelector<HTMLElement>(".anyfile-powerpoint-viewer__slides")!);
    listeners.get("rendercomplete")!();
    const rerendered = context.container.querySelectorAll<HTMLElement>("[data-slide-index]");
    expect(rerendered[2]!.textContent).toContain("Alice Reviewer");
    expect(rerendered[2]!.querySelectorAll(".anyfile-powerpoint-viewer__annotations")).toHaveLength(1);

    await controller.dispose();
  });

  it("reports preview and captures slides via captureImage with target, abort, and dispose guards", async () => {
    const slideHandleDispose = vi.fn();
    const renderSlideToContainer = vi.fn((index: number, host: HTMLElement) => {
      const el = document.createElement("div");
      el.textContent = `Slide ${index + 1} content`;
      host.append(el);
      return { dispose: slideHandleDispose };
    });
    openMock.mockImplementation(async (_bytes, host: HTMLElement) => {
      const slide = document.createElement("div");
      slide.textContent = "Rendered slide";
      host.append(slide);
      return {
        destroy: destroyMock,
        slideCount: 3,
        slideWidth: 960,
        slideHeight: 540,
        renderSlideToContainer,
      };
    });

    const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      type?: string,
    ) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });

    try {
      const context = testContext(validPptx());
      const preview = vi.fn();
      const controller = await powerpointViewer.open({ ...context.context, reportPreview: preview });
      expect(preview).toHaveBeenCalledWith({ outcome: "success", kind: "static" });
      expect(typeof controller.captureImage).toBe("function");

      const first = await controller.captureImage!({ maxDimension: 480 });
      expect(first.type).toBe("image/png");
      expect(renderSlideToContainer).toHaveBeenCalledWith(0, expect.any(HTMLElement), 1);

      const second = await controller.captureImage!({ target: "slide:2", maxDimension: 320 });
      expect(second.type).toBe("image/png");
      expect(renderSlideToContainer).toHaveBeenCalledWith(1, expect.any(HTMLElement), 1);

      const third = await controller.captureImage!({ target: "page:3", maxDimension: 320 });
      expect(third.type).toBe("image/png");
      expect(renderSlideToContainer).toHaveBeenCalledWith(2, expect.any(HTMLElement), 1);
      expect(slideHandleDispose).toHaveBeenCalledTimes(3);

      for (const badTarget of ["slide:0", "slide:4", "page:9", "nope"]) {
        const err = await controller.captureImage!({ target: badTarget, maxDimension: 320 }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AgentError);
        expect((err as AgentError).code).toBe("target-not-found");
      }

      const badDim = await controller.captureImage!({ maxDimension: -10 }).catch((e: unknown) => e);
      expect(badDim).toBeInstanceOf(AgentError);
      expect((badDim as AgentError).code).toBe("invalid-argument");

      const aborted = new AbortController();
      aborted.abort();
      await expect(controller.captureImage!({ maxDimension: 320, signal: aborted.signal })).rejects.toMatchObject({
        name: "AbortError",
      });

      await controller.dispose();
      await expect(controller.captureImage!({ maxDimension: 320 })).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
