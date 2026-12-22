import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError, validateManifest } from "@anyfile/viewer-protocol";
import {
  createDeferredFile,
  createViewerTestContext,
  type ViewerTestContext,
} from "@anyfile/viewer-test";

const { renderAsyncMock } = vi.hoisted(() => ({ renderAsyncMock: vi.fn() }));

vi.mock("docx-preview", () => ({ renderAsync: renderAsyncMock }));

import { wordViewer } from "./index";
import { wordManifest } from "./manifest";

const activeContexts: ViewerTestContext[] = [];

function testContext(file: File) {
  const result = createViewerTestContext(file);
  activeContexts.push(result);
  return result;
}

function validDocx() {
  return new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], "document.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

beforeEach(() => {
  renderAsyncMock.mockReset();
  renderAsyncMock.mockImplementation(async (_bytes, host: HTMLElement, styleHost: HTMLElement) => {
    styleHost.replaceChildren();
    host.replaceChildren();
    const generatedStyle = document.createElement("style");
    generatedStyle.textContent = ".anyfile-docx { color: black; }";
    styleHost.append(generatedStyle);
    const paragraph = document.createElement("p");
    paragraph.textContent = "Rendered document";
    const unsafeLink = document.createElement("a");
    unsafeLink.href = "javascript:alert(1)";
    unsafeLink.textContent = "Unsafe link";
    host.append(paragraph, unsafeLink);
  });
});

afterEach(() => {
  for (const context of activeContexts.splice(0)) context.cleanup();
});

describe("Word viewer protocol compliance", () => {
  it("publishes a valid DOCX manifest", () => {
    expect(() => validateManifest(wordManifest)).not.toThrow();
    expect(wordManifest.formats.flatMap((format) => format.extensions)).toEqual([".docx"]);
  });

  it("renders locally with safe options and disposes repeatedly", async () => {
    const file = validDocx();
    const directRead = vi.spyOn(file, "arrayBuffer");
    const fetchRequest = vi.spyOn(globalThis, "fetch");
    const context = testContext(file);
    const controller = await wordViewer.open(context.context);

    expect(context.container.textContent).toContain("Rendered document");
    expect(context.container.textContent).toContain("document.docx");
    expect(context.container.querySelector(".anyfile-word-viewer__document")?.isConnected).toBe(true);
    expect(context.container.querySelector("a")?.hasAttribute("href")).toBe(false);
    expect(context.container.querySelector("a")?.rel).toBe("noreferrer noopener");
    expect(context.progress.at(-1)?.stage).toBe("ready");
    expect(context.outside.dataset.viewerTestOutside).toBe("untouched");
    expect(directRead).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(renderAsyncMock).toHaveBeenCalledWith(
      file,
      expect.any(HTMLElement),
      expect.any(HTMLElement),
      expect.objectContaining({ renderAltChunks: false, useBase64URL: false }),
    );

    await controller.dispose();
    await controller.dispose();
    expect(context.container.childElementCount).toBe(0);
  });

  it("rejects invalid DOCX signatures without invoking the renderer", async () => {
    const context = testContext(new File(["not a zip"], "broken.docx"));

    await expect(wordViewer.open(context.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(renderAsyncMock).not.toHaveBeenCalled();
    expect(context.container.childElementCount).toBe(0);
  });

  it("honors cancellation while reading", async () => {
    const deferred = createDeferredFile("delayed.docx", 20);
    const context = testContext(deferred.file);
    const opening = wordViewer.open(context.context);

    context.abortController.abort();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(deferred.wasCancelled()).toBe(true);
    expect(context.container.childElementCount).toBe(0);
  });

  it("disposes an active document when aborted", async () => {
    const context = testContext(validDocx());
    const controller = await wordViewer.open(context.context);

    context.abortController.abort();
    expect(context.container.childElementCount).toBe(0);
    await controller.dispose();
    expect(context.container.childElementCount).toBe(0);
  });

  it("reports preview and captures pages via captureImage with protocol guards", async () => {
    renderAsyncMock.mockImplementation(async (_bytes, host: HTMLElement) => {
      host.replaceChildren();
      for (const label of ["Page One Text", "Page Two Text"]) {
        const section = document.createElement("section");
        section.className = "anyfile-docx";
        section.textContent = label;
        host.append(section);
      }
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
      const context = testContext(validDocx());
      const preview = vi.fn();
      const controller = await wordViewer.open({ ...context.context, reportPreview: preview });
      expect(preview).toHaveBeenCalledWith({ outcome: "success", kind: "static" });
      expect(typeof controller.captureImage).toBe("function");

      const page1 = await controller.captureImage!({ maxDimension: 400 });
      expect(page1.type).toBe("image/png");
      expect(ctx2d.drawImage).toHaveBeenCalledTimes(1);

      const page2 = await controller.captureImage!({ target: "page:2", maxDimension: 300 });
      expect(page2.type).toBe("image/png");

      const section2 = await controller.captureImage!({ target: "section:2", maxDimension: 300 });
      expect(section2.type).toBe("image/png");

      const page2Num = await controller.captureImage!({ target: "2", maxDimension: 300 });
      expect(page2Num.type).toBe("image/png");

      for (const badTarget of ["page:0", "page:3", "section:0", "section:3", "invalid"]) {
        const err = await controller.captureImage!({ target: badTarget, maxDimension: 300 }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AgentError);
        expect((err as AgentError).code).toBe("target-not-found");
      }

      const badDim = await controller.captureImage!({ maxDimension: 0 }).catch((e: unknown) => e);
      expect(badDim).toBeInstanceOf(AgentError);
      expect((badDim as AgentError).code).toBe("invalid-argument");

      const aborted = new AbortController();
      aborted.abort();
      await expect(controller.captureImage!({ maxDimension: 300, signal: aborted.signal })).rejects.toMatchObject({
        name: "AbortError",
      });

      await controller.dispose();
      await expect(controller.captureImage!({ maxDimension: 300 })).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
