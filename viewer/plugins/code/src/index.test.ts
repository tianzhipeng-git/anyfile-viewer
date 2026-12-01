import { describe, expect, it } from "vitest";
import { ViewerError, validateManifest } from "@anyfile/viewer-protocol";
import { createOversizedVirtualInputs, createViewerTestContext } from "@anyfile/viewer-test";

import { codeViewer } from "./index";
import { codeManifest } from "./manifest";
import { modeForFileName } from "./modes";

const MAX_CODE_BYTES = 256 * 1024 * 1024;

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
        virtualSize: MAX_CODE_BYTES + 1,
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
});
