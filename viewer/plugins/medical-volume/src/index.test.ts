import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import { createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";
import { medicalVolumeViewer } from "./index";
import { parseVolumeBytes } from "./parser";

function loadFixtureFile(name: string): File {
  const buf = readFileSync(`examples/${name}`);
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  return new File([bytes], name);
}

/** In-process stand-in for the volume worker so the viewer runs without a real Worker. */
class MockWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  terminated = false;

  postMessage(payload: { file: File }) {
    void (async () => {
      if (this.terminated) return;
      try {
        const bytes = new Uint8Array(await payload.file.arrayBuffer());
        const volume = await parseVolumeBytes(bytes, new AbortController().signal);
        if (!this.terminated) this.onmessage?.({ data: { result: volume } } as MessageEvent);
      } catch (error) {
        if (this.terminated) return;
        const err = error instanceof ViewerError
          ? { code: error.code, message: error.message }
          : { code: "invalid-file", message: String(error) };
        this.onmessage?.({ data: { error: err } } as MessageEvent);
      }
    })();
  }

  terminate() {
    this.terminated = true;
  }
}

describe("medicalVolumeViewer plugin lifecycle", () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    (globalThis as unknown as { Worker: typeof MockWorker }).Worker = MockWorker;
  });

  afterEach(() => {
    (globalThis as unknown as { Worker: typeof Worker }).Worker = originalWorker;
  });

  it("opens a real NIfTI volume, renders tri-planar controls, and cleans up on dispose", async () => {
    const file = loadFixtureFile("brain-phantom.nii");
    const test = createViewerTestContext(file);

    try {
      const controller = await medicalVolumeViewer.open({ ...test.context, locale: "en" });
      expectPreviewReported(test, ["static"]);

      const panes = test.container.querySelectorAll(".af-mvol-pane");
      expect(panes.length).toBe(3);

      const status = test.container.querySelector(".af-mvol-status");
      expect(status?.textContent).toContain("Voxel:");
      expect(status?.textContent).toContain("mm");

      // Toggle layout to axial-only
      const layoutSelect = test.container.querySelector<HTMLSelectElement>(".af-mvol-select");
      expect(layoutSelect).toBeTruthy();
      if (layoutSelect) {
        layoutSelect.value = "axial";
        layoutSelect.dispatchEvent(new Event("change"));
        const coronalPane = test.container.querySelector<HTMLElement>('[data-plane="coronal"]');
        expect(coronalPane?.hidden).toBe(true);
      }

      // Repeated dispose is idempotent and clears DOM
      await controller.dispose();
      await controller.dispose();
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("opens a real gzip NRRD volume in zh-CN locale", async () => {
    const file = loadFixtureFile("phantom-3d.nrrd");
    const test = createViewerTestContext(file);

    try {
      const controller = await medicalVolumeViewer.open(test.context);
      expectPreviewReported(test, ["static"]);
      expect(test.container.textContent).toContain("轴位");
      expect(test.container.textContent).toContain("体素");

      await controller.dispose();
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("rejects corrupted input cleanly with no leftover DOM", async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])], "corrupt.nii");
    const test = createViewerTestContext(file);

    try {
      await expect(medicalVolumeViewer.open(test.context)).rejects.toSatisfy(
        (err: unknown) => err instanceof ViewerError && err.code === "invalid-file",
      );
      expect(test.container.childElementCount).toBe(0);
    } finally {
      test.cleanup();
    }
  });

  it("aborts cleanly before open and cleans up when aborted while active", async () => {
    const file = loadFixtureFile("brain-phantom.nii.gz");
    const preAborted = createViewerTestContext(file);
    try {
      preAborted.abortController.abort();
      await expect(medicalVolumeViewer.open(preAborted.context)).rejects.toMatchObject({ name: "AbortError" });
      expect(preAborted.container.childElementCount).toBe(0);
    } finally {
      preAborted.cleanup();
    }

    const active = createViewerTestContext(file);
    try {
      const controller = await medicalVolumeViewer.open(active.context);
      expect(active.container.childElementCount).toBe(1);
      active.abortController.abort();
      expect(active.container.childElementCount).toBe(0);
      await controller.dispose();
    } finally {
      active.cleanup();
    }
  });
});
