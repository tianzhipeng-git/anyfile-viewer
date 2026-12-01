import { describe, expect, it } from "vitest";
import { ViewerError, validateManifest } from "@anyfile/viewer-protocol";
import { createOversizedVirtualInputs, createViewerTestContext } from "@anyfile/viewer-test";

import { ACE_FULL_LOAD_MAX_BYTES, MAX_FILE_BYTES, codeViewer } from "./index";
import { codeManifest } from "./manifest";
import { modeForFileName } from "./modes";
import { WINDOW_BYTES } from "./text-window";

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
    try {
      const controller = await codeViewer.open({ ...test.context, locale: "zh-CN" });
      try {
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
        controller.dispose();
        controller.dispose(); // idempotent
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
        controller.dispose();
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
        controller.dispose();
      }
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
});
