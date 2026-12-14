import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateManifest, type Locale } from "@anyfile/viewer-protocol";
import {
  createDeferredFile,
  createViewerTestContext,
  expectPreviewReported,
  type ViewerTestContext,
} from "@anyfile/viewer-test";

import { largeLogManifest, largeLogViewer } from "./index";

const LOG_SAMPLE = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/app-server.log")));
const JSONL_SAMPLE = new Uint8Array(readFileSync(resolve(process.cwd(), "examples/events.jsonl")));
const contexts: ViewerTestContext[] = [];

function createContext(bytes: Uint8Array, name: string, locale: Locale = "en") {
  const test = createViewerTestContext(new File([bytes.slice()], name, { type: "text/plain" }));
  contexts.push(test);
  return { ...test, context: { ...test.context, locale } };
}

afterEach(() => {
  for (const ctx of contexts.splice(0)) ctx.cleanup();
});

describe("largeLogViewer", () => {
  it("exports a valid manifest", () => {
    expect(() => validateManifest(largeLogManifest)).not.toThrow();
    expect(largeLogManifest.id).toBe("large-log-stream");
  });

  it("opens real .log sample, highlights levels, filters by regex & level, and inspects a row", async () => {
    const test = createContext(LOG_SAMPLE, "app-server.log", "en");
    const controller = await largeLogViewer.open(test.context);

    expectPreviewReported(test, ["structure"]);
    expect(test.container.querySelectorAll(".anyfile-log__row").length).toBe(11);
    expect(test.container.querySelectorAll(".anyfile-log__row--error").length).toBe(2);
    expect(test.container.querySelectorAll(".anyfile-log__row--fatal").length).toBe(1);

    // Search with regex mode enabled.
    const input = test.container.querySelector<HTMLInputElement>(".anyfile-log__input")!;
    const regexBtn = test.container.querySelector<HTMLButtonElement>('[title="Regular expression"]')!;
    regexBtn.click();
    input.value = "req-100[12]";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    await vi.waitFor(() => {
      expect(test.container.querySelectorAll(".anyfile-log__row").length).toBe(3);
      expect(test.container.querySelectorAll(".anyfile-log__text mark").length).toBeGreaterThanOrEqual(3);
    });

    // Click first matched row to open detail inspector.
    test.container.querySelector<HTMLElement>(".anyfile-log__row")!.click();
    await vi.waitFor(() => {
      expect(test.container.querySelector(".anyfile-log__inspector--open")).not.toBeNull();
      expect(test.container.querySelector(".anyfile-log__inspector")?.textContent).toContain("req-1001");
    });

    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("opens real .jsonl sample and renders structured fields in the inspector", async () => {
    const test = createContext(JSONL_SAMPLE, "events.jsonl", "zh-CN");
    const controller = await largeLogViewer.open(test.context);

    expectPreviewReported(test, ["structure"]);
    expect(test.container.querySelector(".anyfile-log__badge")?.textContent).toContain("JSONL");
    expect(test.container.querySelectorAll(".anyfile-log__row").length).toBe(5);

    // Inspect the error JSONL entry (3rd row).
    test.container.querySelectorAll<HTMLElement>(".anyfile-log__row")[2].click();
    await vi.waitFor(() => {
      const inspectorText = test.container.querySelector(".anyfile-log__inspector")?.textContent ?? "";
      expect(inspectorText).toContain("E_TIMEOUT");
      expect(inspectorText).toContain("eu-west-1");
    });

    await controller.dispose();
  });

  it("opens CSV and shows header strip + column-mapped inspector", async () => {
    const csv = new TextEncoder().encode("timestamp,service,status\n2026-12-09,billing,500\n");
    const test = createContext(csv, "audit.csv", "en");
    const controller = await largeLogViewer.open(test.context);

    expect(test.container.querySelector(".anyfile-log__header")?.textContent).toContain("timestamp | service | status");
    test.container.querySelectorAll<HTMLElement>(".anyfile-log__row")[1].click();
    await vi.waitFor(() => {
      const inspectorText = test.container.querySelector(".anyfile-log__inspector")?.textContent ?? "";
      expect(inspectorText).toContain("billing");
      expect(inspectorText).toContain("500");
    });

    await controller.dispose();
  });

  it("rejects binary disguised files with invalid-file", async () => {
    const test = createContext(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]), "fake.log", "en");
    await expect(largeLogViewer.open(test.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(test.container.childElementCount).toBe(0);
  });

  it("cancels an in-flight open cleanly", async () => {
    const deferred = createDeferredFile("huge.log", 8192);
    const test = createViewerTestContext(deferred.file);
    contexts.push(test);
    const opening = largeLogViewer.open(test.context);
    test.abortController.abort();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(test.container.childElementCount).toBe(0);
  });
});
