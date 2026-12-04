import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, expectPreviewReported, type ViewerTestContext } from "@anyfile/viewer-test";

import { oraKritaViewer } from "./index";

const contexts: ViewerTestContext[] = [];

function sample(name: string): File {
  return new File([new Uint8Array(readFileSync(join(process.cwd(), "examples", name)))], name);
}

function context(file: File) {
  const result = createViewerTestContext(file);
  contexts.push(result);
  return result;
}

const canvasContext = {
  setTransform: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn(),
};

beforeEach(() => {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 64, height: 128, close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  for (const item of contexts.splice(0)) item.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ora-krita viewer", () => {
  it("opens a real Krita document: renders composite, lists nested layers", async () => {
    const test = context(sample("Comics-USTemplate.kra"));
    const controller = await oraKritaViewer.open(test.context);

    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(test.container.querySelector(".anyfile-ora-krita__canvas")).not.toBeNull();
    // Layer tree: Page0 group + its 5 children + Background = 7 rows.
    const rows = test.container.querySelectorAll(".anyfile-ora-krita__row");
    expect(rows).toHaveLength(7);
    expect(test.container.textContent).toContain("Page0");
    expect(test.container.textContent).toContain("Background");
    expect(test.progress.at(-1)?.stage).toBe("ready");
    expectPreviewReported(test, ["static"]);

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("falls back to the OpenRaster thumbnail when no merged image exists", async () => {
    const test = context(sample("smallimage.ora"));
    const controller = await oraKritaViewer.open(test.context);
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(test.container.textContent).toContain("background");
    expectPreviewReported(test, ["static"]);
    await controller.dispose();
  });

  it("rejects non-layered input and leaves nothing behind", async () => {
    const test = context(new File([new Uint8Array(16)], "photo.png"));
    await expect(oraKritaViewer.open(test.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(test.container.childElementCount).toBe(0);
  });

  it("disposes cleanly when aborted mid-open", async () => {
    const test = context(sample("Comics-USTemplate.kra"));
    test.abortController.abort();
    await expect(oraKritaViewer.open(test.context)).rejects.toBeDefined();
    expect(test.container.childElementCount).toBe(0);
  });
});
