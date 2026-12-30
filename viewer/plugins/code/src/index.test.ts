import { describe, expect, it, vi } from "vitest";
import { ViewerError, validateManifest } from "@anyfile/viewer-protocol";
import { createOversizedVirtualInputs, createViewerTestContext } from "@anyfile/viewer-test";

import { ACE_FULL_LOAD_MAX_BYTES, MAX_FILE_BYTES, codeViewer } from "./index";
import { codeManifest } from "./manifest";
import { modeForFileName } from "./modes";
import { MAX_ROW_BYTES, WINDOW_BYTES } from "./text-window";

const encoder = new TextEncoder();

async function flushAsync() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

function createVirtualChunkedTextFile(
  name: string,
  size: number,
  chunkAt: (offset: number, length: number) => Uint8Array<ArrayBuffer>,
): { readonly file: File; readonly reads: Array<{ start: number; end: number }> } {
  const reads: Array<{ start: number; end: number }> = [];
  const makeSlice = (sliceStart: number, sliceSize: number, isRoot: boolean): Blob => {
    const base = isRoot ? new File([], name, { type: "text/plain" }) : new Blob([], { type: "text/plain" });
    Object.defineProperty(base, "size", { configurable: true, value: sliceSize });
    Object.defineProperty(base, "slice", {
      configurable: true,
      value(start = 0, end = sliceSize) {
        const s = Math.max(0, Math.min(sliceSize, Math.trunc(start)));
        const e = Math.max(s, Math.min(sliceSize, Math.trunc(end)));
        return makeSlice(sliceStart + s, e - s, false);
      },
    });
    Object.defineProperty(base, "stream", {
      configurable: true,
      value() {
        if (isRoot) {
          throw new Error("Full-file stream() must not be called on large files");
        }
        reads.push({ start: sliceStart, end: sliceStart + sliceSize });
        let sent = false;
        return new ReadableStream<Uint8Array<ArrayBuffer>>({
          pull(controller) {
            if (sent) {
              controller.close();
              return;
            }
            sent = true;
            controller.enqueue(chunkAt(sliceStart, sliceSize));
            controller.close();
          },
        });
      },
    });
    return base;
  };

  return { file: makeSlice(0, size, true) as File, reads };
}

describe("Code viewer", () => {
  it("publishes a valid manifest with code and text formats", () => {
    expect(() => validateManifest(codeManifest)).not.toThrow();
    expect(codeManifest.formats[0].extensions).toContain(".txt");
    expect(codeManifest.formats[0].extensions).toContain(".json");
    expect(codeManifest.formats[0].extensions).toContain(".xml");
    expect(codeManifest.formats[0].fileNames).toContain("Dockerfile");
  });

  it("selects Ace modes from extensions and well-known file names", () => {
    expect(modeForFileName("src/App.tsx")).toBe("tsx");
    expect(modeForFileName("config.json")).toBe("json");
    expect(modeForFileName("Dockerfile")).toBe("dockerfile");
    expect(modeForFileName("README.txt")).toBe("plain_text");
    expect(modeForFileName("unknown.data")).toBe("plain_text");
  });

  it("rejects files over 256 MiB with localized resource-limit errors before reading", async () => {
    for (const [locale, expectedText] of [
      ["zh-CN", "256 MiB"],
      ["en", "256 MiB"],
    ] as const) {
      const { file, tracker } = createOversizedVirtualInputs("large.ts", {
        virtualSize: MAX_FILE_BYTES + 1,
        forbidFullFileRead: true,
      });
      const test = createViewerTestContext(file);
      try {
        let caught: unknown;
        try {
          await codeViewer.open({ ...test.context, locale });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(ViewerError);
        expect((caught as ViewerError).code).toBe("resource-limit");
        expect((caught as ViewerError).message).toContain(expectedText);
        expect(tracker.stats().readCount).toBe(0);
        expect(tracker.stats().totalBytesRead).toBe(0);
        expect(test.progress).toHaveLength(0);
      } finally {
        test.cleanup();
      }
    }
  });

  it("rejects pre-aborted open calls with AbortError without reading", async () => {
    const { file, tracker } = createOversizedVirtualInputs("aborted.ts", {
      virtualSize: 128,
      forbidFullFileRead: true,
    });
    const test = createViewerTestContext(file);
    test.abortController.abort();
    try {
      await expect(codeViewer.open(test.context)).rejects.toMatchObject({ name: "AbortError" });
      expect(tracker.stats().readCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("opens 256 MiB files in chunked virtual-window mode without reading the full file", async () => {
    const seed = encoder.encode("2026-12-02 INFO boot started\n2026-12-02 INFO worker ready\n");
    const { file, tracker } = createOversizedVirtualInputs("server.log", {
      virtualSize: MAX_FILE_BYTES,
      seedBytes: seed,
      forbidFullFileRead: true,
      maxSliceBytes: WINDOW_BYTES,
      maxTotalBytesRead: WINDOW_BYTES,
    });
    const test = createViewerTestContext(file);
    const reportPreview = vi.fn();
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "zh-CN", reportPreview });
      try {
        expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "static" });
        const stats = tracker.stats();
        expect(stats.violations).toEqual([]);
        expect(stats.fullFileReads).toBe(0);
        expect(stats.maxSingleReadBytes).toBeLessThanOrEqual(WINDOW_BYTES);
        expect(stats.totalBytesRead).toBeLessThanOrEqual(WINDOW_BYTES);

        const root = test.container.querySelector(".anyfile-code-large");
        expect(root).not.toBeNull();
        expect(root?.textContent).toContain("256.0 MiB");
        expect(root?.textContent).toContain("boot started");
        expect(root?.textContent).toContain("worker ready");

        const firstRow = root?.querySelector<HTMLElement>(".anyfile-code-large__row");
        expect(firstRow?.dataset.line).toBe("1");
        expect(firstRow?.dataset.offset).toBe("0");
        expect(test.progress.at(-1)?.stage).toBe("ready");
      } finally {
        await controller.dispose();
        await controller.dispose(); // idempotent
      }
      expect(test.container.querySelector(".anyfile-code-large")).toBeNull();
    } finally {
      test.cleanup();
    }
  });

  it("navigates across chunks via End/Top buttons and virtual scroll using bounded slices", async () => {
    const fileSize = ACE_FULL_LOAD_MAX_BYTES * 4; // 16 MiB
    const headText = "HEAD_LINE_1\nHEAD_LINE_2\n";
    const tailText = "\nTAIL_LINE_PENULTIMATE\nTAIL_LINE_FINAL\n";
    const { file, reads } = createVirtualChunkedTextFile("big.log", fileSize, (offset, length) => {
      const buf = new Uint8Array(length);
      buf.fill(0x20); // spaces
      for (let i = 63; i < length; i += 64) buf[i] = 0x0a;
      if (offset === 0) {
        buf.set(encoder.encode(headText), 0);
      }
      if (offset + length >= fileSize) {
        const tailBytes = encoder.encode(tailText);
        buf.set(tailBytes, Math.max(0, length - tailBytes.byteLength));
      }
      return buf;
    });

    const test = createViewerTestContext(file);
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "en" });
      try {
        expect(reads).toHaveLength(1);
        expect(reads[0]).toEqual({ start: 0, end: WINDOW_BYTES });
        expect(test.container.textContent).toContain("HEAD_LINE_1");

        const endBtn = test.container.querySelector<HTMLButtonElement>('button[data-action="end"]');
        const topBtn = test.container.querySelector<HTMLButtonElement>('button[data-action="top"]');
        expect(endBtn?.disabled).toBe(false);
        expect(topBtn?.disabled).toBe(true);

        endBtn?.click();
        await flushAsync();

        expect(reads.at(-1)).toEqual({ start: fileSize - WINDOW_BYTES, end: fileSize });
        expect(test.container.textContent).toContain("TAIL_LINE_FINAL");
        expect(endBtn?.disabled).toBe(true);
        expect(topBtn?.disabled).toBe(false);

        topBtn?.click();
        await flushAsync();

        expect(test.container.textContent).toContain("HEAD_LINE_1");
        expect(topBtn?.disabled).toBe(true);

        // Scroll viewport to midpoint -> triggers bounded slice around midpoint
        const viewport = test.container.querySelector<HTMLElement>(".anyfile-code-large__viewport");
        const surface = test.container.querySelector<HTMLElement>(".anyfile-code-large__surface");
        expect(viewport).not.toBeNull();
        expect(surface).not.toBeNull();
        const virtualHeight = Number.parseInt(surface!.style.height, 10);
        expect(virtualHeight).toBeGreaterThan(1000);
        viewport!.scrollTop = Math.floor(virtualHeight / 2);
        viewport!.dispatchEvent(new Event("scroll"));
        await flushAsync();

        const midRead = reads.at(-1)!;
        expect(midRead.start).toBeGreaterThan(fileSize * 0.25);
        expect(midRead.end).toBeLessThan(fileSize * 0.75);
        expect(reads.every((r) => r.end - r.start <= WINDOW_BYTES)).toBe(true);
      } finally {
        await controller.dispose();
      }
    } finally {
      test.cleanup();
    }
  });

  it("displays an accessible alert when a background window read fails", async () => {
    const fileSize = ACE_FULL_LOAD_MAX_BYTES * 2;
    let shouldFail = false;
    const { file } = createVirtualChunkedTextFile("flaky.log", fileSize, () => {
      if (shouldFail) throw new Error("Simulated disk read error");
      return encoder.encode("ok line 1\nok line 2\n");
    });

    const test = createViewerTestContext(file);
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "en" });
      try {
        shouldFail = true;
        const endBtn = test.container.querySelector<HTMLButtonElement>('button[data-action="end"]');
        endBtn?.click();
        await flushAsync();

        const alert = test.container.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain("Unable to read");
      } finally {
        await controller.dispose();
      }
    } finally {
      test.cleanup();
    }
  });

  it("paginates Next cleanly on CRLF lines and wrapped continuation rows without repeating rows", async () => {
    // 1) CRLF file (> 4 MiB): each line is 16 bytes "LINE_00001\r\n" padded to 16 bytes
    const lineWidth = 16;
    const fileSize = ACE_FULL_LOAD_MAX_BYTES * 2;
    const { file: crlfFile } = createVirtualChunkedTextFile("crlf.log", fileSize, (offset, length) => {
      const buf = new Uint8Array(length);
      const startLine = Math.floor(offset / lineWidth);
      const endLine = Math.ceil((offset + length) / lineWidth);
      for (let idx = startLine; idx < endLine; idx += 1) {
        const text = `LINE_${String(idx + 1).padStart(9, "0")}\r\n`;
        const encoded = encoder.encode(text);
        const lineStart = idx * lineWidth;
        for (let j = 0; j < encoded.byteLength; j += 1) {
          const abs = lineStart + j;
          if (abs >= offset && abs < offset + length) {
            buf[abs - offset] = encoded[j];
          }
        }
      }
      return buf;
    });

    const crlfTest = createViewerTestContext(crlfFile);
    try {
      const controller = await codeViewer.open({ ...crlfTest.context, locale: "en" });
      try {
        const status = crlfTest.container.querySelector<HTMLElement>(".anyfile-code-large__status");
        const nextBtn = crlfTest.container.querySelector<HTMLButtonElement>('button[data-action="next"]');
        // Default viewport height 480 / 20 = 24 visible rows -> Lines 1–24
        expect(status?.textContent).toContain("Lines 1–24");

        nextBtn?.click();
        await flushAsync();

        // Must advance to Line 25 without repeating Line 24
        expect(status?.textContent).toContain("Lines 25–48");
        const viewport = crlfTest.container.querySelector<HTMLElement>(".anyfile-code-large__viewport")!;
        const rowsLayer = crlfTest.container.querySelector<HTMLElement>(".anyfile-code-large__rows")!;
        const layerTop = Number(/translateY\((-?\d+(?:\.\d+)?)px\)/.exec(rowsLayer.style.transform)?.[1] ?? 0);
        const visibleOffsetIdx = Math.round((viewport.scrollTop - layerTop) / 20);
        const renderedRows = crlfTest.container.querySelectorAll<HTMLElement>(".anyfile-code-large__row");
        expect(renderedRows[visibleOffsetIdx]?.dataset.line).toBe("25");
        expect(renderedRows[visibleOffsetIdx]?.dataset.offset).toBe(String(24 * lineWidth));
      } finally {
        await controller.dispose();
      }
    } finally {
      crlfTest.cleanup();
    }

    // 2) Single minified physical line wrapped into MAX_ROW_BYTES continuation rows (> 4 MiB)
    const { file: wrappedFile } = createVirtualChunkedTextFile("minified.json", fileSize, (offset, length) => {
      const buf = new Uint8Array(length);
      for (let i = 0; i < length; i += 1) {
        const segIdx = Math.floor((offset + i) / MAX_ROW_BYTES);
        buf[i] = 0x41 + (segIdx % 26); // 'A', 'B', ...
      }
      return buf;
    });

    const wrappedTest = createViewerTestContext(wrappedFile);
    try {
      const controller = await codeViewer.open({ ...wrappedTest.context, locale: "en" });
      try {
        const nextBtn = wrappedTest.container.querySelector<HTMLButtonElement>('button[data-action="next"]');
        const firstRow = wrappedTest.container.querySelector<HTMLElement>(".anyfile-code-large__row");
        expect(Number(firstRow?.dataset.offset)).toBe(0);

        nextBtn?.click();
        await flushAsync();

        const viewport = wrappedTest.container.querySelector<HTMLElement>(".anyfile-code-large__viewport")!;
        const rowsLayer = wrappedTest.container.querySelector<HTMLElement>(".anyfile-code-large__rows")!;
        const layerTop = Number(/translateY\((-?\d+(?:\.\d+)?)px\)/.exec(rowsLayer.style.transform)?.[1] ?? 0);
        const visibleOffsetIdx = Math.round((viewport.scrollTop - layerTop) / 20);
        const secondPageRows = wrappedTest.container.querySelectorAll<HTMLElement>(".anyfile-code-large__row");
        // 24 visible rows of MAX_ROW_BYTES each -> next page starts at exact offset 24 * MAX_ROW_BYTES
        expect(Number(secondPageRows[visibleOffsetIdx]?.dataset.offset)).toBe(24 * MAX_ROW_BYTES);
      } finally {
        await controller.dispose();
      }
    } finally {
      wrappedTest.cleanup();
    }
  });

  it("preserves row-by-row vertical wheel scrolling when virtual height is capped", async () => {
    // 64 MiB file with 64-byte lines -> ~1,048,576 rows -> 20,971,520px > 8,000,000px cap
    const lineWidth = 64;
    const fileSize = 64 * 1024 * 1024;
    const { file, reads } = createVirtualChunkedTextFile("capped.log", fileSize, (offset, length) => {
      const buf = new Uint8Array(length);
      const startLine = Math.floor(offset / lineWidth);
      const endLine = Math.ceil((offset + length) / lineWidth);
      for (let idx = startLine; idx < endLine; idx += 1) {
        const prefix = `ROW_${String(idx + 1).padStart(7, "0")} `;
        const encoded = encoder.encode(prefix);
        const lineStart = idx * lineWidth;
        for (let j = 0; j < lineWidth; j += 1) {
          const abs = lineStart + j;
          if (abs >= offset && abs < offset + length) {
            buf[abs - offset] = j === lineWidth - 1 ? 0x0a : j < encoded.byteLength ? encoded[j] : 0x78;
          }
        }
      }
      return buf;
    });

    const test = createViewerTestContext(file);
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "en" });
      const viewport = test.container.querySelector<HTMLElement>(".anyfile-code-large__viewport")!;
      const surface = test.container.querySelector<HTMLElement>(".anyfile-code-large__surface")!;
      const firstRenderedLine = () =>
        test.container.querySelector<HTMLElement>(".anyfile-code-large__row")?.dataset.line;

      try {
        expect(surface.style.height).toBe("8000000px");
        expect(firstRenderedLine()).toBe("1");

        // Fractional wheel deltas accumulate cleanly: 8 + 8 = 16 (< 20px, stays on line 1), + 8 = 24 -> line 2 (rem 4)
        const w1 = new WheelEvent("wheel", { deltaY: 8, cancelable: true });
        viewport.dispatchEvent(w1);
        expect(w1.defaultPrevented).toBe(true);
        expect(firstRenderedLine()).toBe("1");

        const w2 = new WheelEvent("wheel", { deltaY: 8, cancelable: true });
        viewport.dispatchEvent(w2);
        expect(w2.defaultPrevented).toBe(true);
        expect(firstRenderedLine()).toBe("1");

        const w3 = new WheelEvent("wheel", { deltaY: 8, cancelable: true });
        viewport.dispatchEvent(w3);
        expect(w3.defaultPrevented).toBe(true);
        expect(firstRenderedLine()).toBe("2");

        // Remaining 4px + 16px = 20px -> advances to line 3
        const w4 = new WheelEvent("wheel", { deltaY: 16, cancelable: true });
        viewport.dispatchEvent(w4);
        expect(w4.defaultPrevented).toBe(true);
        expect(firstRenderedLine()).toBe("3");

        // Negative vertical wheel retreats sequentially by 1 row back to line 2
        const wUp = new WheelEvent("wheel", { deltaY: -20, cancelable: true });
        viewport.dispatchEvent(wUp);
        expect(wUp.defaultPrevented).toBe(true);
        expect(firstRenderedLine()).toBe("2");

        // ctrlKey pinch-zoom must not be intercepted (define ctrlKey explicitly for happy-dom WheelEvent)
        const wZoom = new WheelEvent("wheel", { deltaY: 40, ctrlKey: true, cancelable: true });
        Object.defineProperty(wZoom, "ctrlKey", { value: true });
        viewport.dispatchEvent(wZoom);
        expect(wZoom.defaultPrevented).toBe(false);
        expect(firstRenderedLine()).toBe("2");

        // Predominantly horizontal wheel must not be intercepted
        const wHoriz = new WheelEvent("wheel", { deltaX: 60, deltaY: 10, cancelable: true });
        viewport.dispatchEvent(wHoriz);
        expect(wHoriz.defaultPrevented).toBe(false);
        expect(firstRenderedLine()).toBe("2");

        // Native scrollbar drag still performs coarse byte-offset seek
        viewport.scrollTop = 4_000_000;
        viewport.dispatchEvent(new Event("scroll"));
        await flushAsync();
        const midRead = reads.at(-1)!;
        expect(midRead.start).toBeGreaterThan(fileSize * 0.4);
        expect(midRead.end).toBeLessThan(fileSize * 0.6);
      } finally {
        await controller.dispose();
      }

      // Wheel listener is removed on dispose()
      const wAfterDispose = new WheelEvent("wheel", { deltaY: 20, cancelable: true });
      viewport.dispatchEvent(wAfterDispose);
      expect(wAfterDispose.defaultPrevented).toBe(false);
    } finally {
      test.cleanup();
    }
  });

  it("cleans up cleanly when aborted while active", async () => {
    const { file } = createOversizedVirtualInputs("active-abort.log", {
      virtualSize: ACE_FULL_LOAD_MAX_BYTES + 1024,
      seedBytes: encoder.encode("line 1\nline 2\n"),
      forbidFullFileRead: true,
      maxSliceBytes: WINDOW_BYTES,
    });
    const test = createViewerTestContext(file);
    try {
      await codeViewer.open(test.context);
      expect(test.container.querySelector(".anyfile-code-large")).not.toBeNull();
      test.abortController.abort();
      expect(test.container.querySelector(".anyfile-code-large")).toBeNull();
    } finally {
      test.cleanup();
    }
  });

  it("re-decodes the visible large-file window when switching to a non-UTF-8 encoding", async () => {
    // GBK bytes for "中文\n" (D6 D0 CE C4 0A) padded to a > 4 MiB file.
    const gbkLine = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0x0a]);
    const fileSize = ACE_FULL_LOAD_MAX_BYTES * 2;
    const { file } = createVirtualChunkedTextFile("legacy.log", fileSize, (offset, length) => {
      const buf = new Uint8Array(length);
      buf.fill(0x0a);
      if (offset === 0) buf.set(gbkLine, 0);
      return buf;
    });

    const test = createViewerTestContext(file);
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "en" });
      try {
        expect(test.container.textContent).not.toContain("中文");

        const select = test.container.querySelector<HTMLSelectElement>(".anyfile-code-large__encoding select");
        expect(select).not.toBeNull();
        expect(select?.disabled).toBe(false);
        select!.value = "gbk";
        select!.dispatchEvent(new Event("change"));
        await flushAsync();

        expect(test.container.textContent).toContain("中文");
      } finally {
        await controller.dispose();
      }
    } finally {
      test.cleanup();
    }
  });
});
