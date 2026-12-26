import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, truncated } from "@anyfile/viewer-test";

import { parseFitsStructure } from "./fits";
import { decodeFitsImage } from "./image";
import { fitsViewer } from "./index";
import { MAX_FILE_BYTES } from "./limits";
import type { FitsRenderedImage } from "./model";

const examplesDir = join(import.meta.dirname, "..", "examples");
const cleanupQueue: Array<() => void> = [];

function loadExampleFile(name: string): File {
  return new File([readFileSync(join(examplesDir, name))], name);
}

class MockWorker extends EventTarget {
  static instances: MockWorker[] = [];
  terminated = false;

  constructor() {
    super();
    MockWorker.instances.push(this);
  }

  postMessage(request: { file: File; hdu: { summary: { index: number } } }) {
    void (async () => {
      try {
        const image = await decodeFitsImage(request.file, new AbortController().signal, request.hdu as never);
        this.dispatchEvent(new MessageEvent("message", { data: { result: image } }));
      } catch (error) {
        this.dispatchEvent(new MessageEvent("message", { data: { error: { code: "invalid-file", message: String(error) } } }));
      }
    })();
  }

  terminate() {
    this.terminated = true;
  }
}

beforeEach(() => {
  MockWorker.instances = [];
  vi.stubGlobal("Worker", MockWorker);
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ close: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ setTransform: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  while (cleanupQueue.length > 0) cleanupQueue.pop()?.();
  document.body.replaceChildren();
});

describe("FITS structure parser", () => {
  it("reads the image HDU with WCS metadata", async () => {
    const document = await parseFitsStructure(loadExampleFile("orion-nebula.fits"), new AbortController().signal);
    expect(document.hdus).toHaveLength(1);
    const hdu = document.hdus[0];
    expect(hdu.summary.kind).toBe("primary");
    expect(hdu.summary.axes).toEqual([64, 48]);
    expect(hdu.summary.bitpix).toBe(-32);
    expect(hdu.summary.dataBytes).toBe(64 * 48 * 4);
    expect(hdu.image).toMatchObject({ width: 64, height: 48, bitpix: -32, bscale: 1, bzero: 0 });
    expect(hdu.image?.wcs).toMatchObject({ ctype1: "RA---TAN", ctype2: "DEC--TAN", crval1: 83.82208, crpix1: 32 });
    expect(hdu.header.map.get("OBJECT")?.value).toMatchObject({ kind: "string", value: "M42 Orion Nebula" });
    expect(hdu.header.map.get("OBJECT")?.comment).toBe("observed target");
  });

  it("reads the BINTABLE extension columns and rows", async () => {
    const document = await parseFitsStructure(loadExampleFile("star-catalog.fits"), new AbortController().signal);
    expect(document.hdus).toHaveLength(2);
    expect(document.hdus[0].summary.empty).toBe(true);
    const table = document.hdus[1];
    expect(table.summary.kind).toBe("bintable");
    expect(table.summary.extname).toBe("CATALOG");
    expect(table.table).toMatchObject({ rowCount: 20, rowBytes: 40 });
    expect(table.table?.columns.map((column) => column.name)).toEqual(["ID", "NAME", "RA", "DEC", "FLUX", "MAG"]);
    expect(table.table?.columns[4]).toMatchObject({ tform: "E", tunit: "mJy" });
  });
});

describe("fits image decoder", () => {
  it("stretches the float image to RGBA with statistics", async () => {
    const document = await parseFitsStructure(loadExampleFile("orion-nebula.fits"), new AbortController().signal);
    const image = await decodeFitsImage(loadExampleFile("orion-nebula.fits"), new AbortController().signal, document.hdus[0]);
    expect(image.width).toBe(64);
    expect(image.height).toBe(48);
    expect(image.data.byteLength).toBe(64 * 48 * 4);
    expect(image.min).toBeCloseTo(69.714, 2);
    expect(image.max).toBeCloseTo(1609.99, 1);
    expect(image.mean).toBeCloseTo(425.57, 1);
    expect(image.data[3]).toBe(255);
  });
});

describe("fits viewer lifecycle", () => {
  it("opens the image tab and reports a structure preview", async () => {
    const ctx = createViewerTestContext(loadExampleFile("orion-nebula.fits"));
    cleanupQueue.push(() => ctx.cleanup());
    const reportPreview = vi.fn();
    const controller = await fitsViewer.open({ ...ctx.context, reportPreview });
    expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "structure" });
    expect(ctx.container.textContent).toContain("FITS");
    expect(ctx.container.querySelector("canvas")).not.toBeNull();
    await vi.waitFor(() => expect(ctx.container.textContent).toContain("RA---TAN"));
    await controller.dispose();
    await controller.dispose();
    expect(ctx.container.childElementCount).toBe(0);
    expect(ctx.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("opens the table tab, pages rows and filters", async () => {
    const ctx = createViewerTestContext(loadExampleFile("star-catalog.fits"));
    cleanupQueue.push(() => ctx.cleanup());
    const controller = await fitsViewer.open(ctx.context);
    const tableTab = [...ctx.container.querySelectorAll("button")].find((button) => button.textContent === "数据表")!;
    tableTab.click();
    await vi.waitFor(() => expect(ctx.container.textContent).toContain("star-00"));
    expect(ctx.container.textContent).toContain("star-19");

    const search = ctx.container.querySelector("input[type='search']") as HTMLInputElement;
    search.value = "star-05";
    search.dispatchEvent(new Event("input"));
    await vi.waitFor(() => {
      expect(ctx.container.textContent).toContain("star-05");
      expect(ctx.container.textContent).not.toContain("star-00");
    });
    await controller.dispose();
  });

  it("rejects disguised, truncated and oversized inputs cleanly", async () => {
    for (const bad of ["disguised-text.fits", "truncated-header.fits"]) {
      const ctx = createViewerTestContext(loadExampleFile(bad));
      cleanupQueue.push(() => ctx.cleanup());
      await expect(fitsViewer.open(ctx.context)).rejects.toMatchObject({ code: "invalid-file" });
      expect(ctx.container.childElementCount).toBe(0);
    }
    const imageBytes = new Uint8Array(readFileSync(join(examplesDir, "orion-nebula.fits")));
    const truncatedCtx = createViewerTestContext(new File([truncated(imageBytes, 1000).slice().buffer], "short.fits"));
    cleanupQueue.push(() => truncatedCtx.cleanup());
    await expect(fitsViewer.open(truncatedCtx.context)).rejects.toMatchObject({ code: "invalid-file" });

    const oversizedFile = new File(["SIMPLE  =                    T"], "huge.fits");
    Object.defineProperty(oversizedFile, "size", { value: MAX_FILE_BYTES + 1 });
    const limitCtx = createViewerTestContext(oversizedFile);
    cleanupQueue.push(() => limitCtx.cleanup());
    await expect(fitsViewer.open(limitCtx.context)).rejects.toMatchObject({ code: "resource-limit" });
  });

  it("handles opening and active abort cleanly", async () => {
    const ctx = createViewerTestContext(loadExampleFile("orion-nebula.fits"));
    cleanupQueue.push(() => ctx.cleanup());
    ctx.abortController.abort();
    await expect(fitsViewer.open(ctx.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(ctx.container.childElementCount).toBe(0);

    const active = createViewerTestContext(loadExampleFile("orion-nebula.fits"));
    cleanupQueue.push(() => active.cleanup());
    await fitsViewer.open(active.context);
    expect(active.container.childElementCount).toBe(1);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    expect(active.outside.dataset.viewerTestOutside).toBe("untouched");
  });
});

export type { FitsRenderedImage };
