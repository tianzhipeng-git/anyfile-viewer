import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, truncated } from "@anyfile/viewer-test";

import { minidumpViewer } from "./index";
import { MAX_FILE_BYTES } from "./limits";
import { parseMinidump } from "./minidump";

const examplesDir = join(import.meta.dirname, "..", "examples");
const cleanupQueue: Array<() => void> = [];

function loadExampleFile(name: string): File {
  const bytes = readFileSync(join(examplesDir, name));
  return new File([bytes], name);
}

afterEach(() => {
  while (cleanupQueue.length > 0) cleanupQueue.pop()?.();
});

describe("minidump parser and viewer", () => {
  it("parses the Windows x86 access-violation dump", async () => {
    const report = await parseMinidump(loadExampleFile("windows-x86-crash.dmp"), new AbortController().signal);
    expect(report.system?.architecture).toBe("x86");
    expect(report.system?.platform).toBe("Windows NT");
    expect(report.system?.osVersion).toBe("5.1");
    expect(report.system?.build).toBe(2600);
    expect(report.process?.pid).toBe(3932);
    expect(report.exception).toMatchObject({
      threadId: 3060,
      code: "0xc0000005",
      codeName: "ACCESS_VIOLATION",
      address: "0x0040429e",
    });
    expect(report.exception?.parameters).toHaveLength(2);
    expect(report.threadCount).toBe(2);
    expect(report.threads.map((thread) => thread.id)).toEqual([3060, 4544]);
    expect(report.threads[0].stackSize).toBe(3300);
    expect(report.moduleCount).toBe(13);
    expect(report.modules[0]).toMatchObject({ base: "0x00400000", size: 184320, name: "c:\\test_app.exe" });
    expect(report.modules.some((module) => module.name.toLowerCase().endsWith("ntdll.dll"))).toBe(true);
    expect(report.memoryRanges).toHaveLength(3);
    expect(report.timestamp).toBe("2007-02-14T19:13:55.000Z");
    expect(report.streams.some((stream) => stream.name === "SystemInfo")).toBe(true);
    expect(report.notices).toEqual([]);
  });

  it("mounts the inspector UI, switches tabs, filters rows, and keeps lifecycle clean", async () => {
    const testCtx = createViewerTestContext(loadExampleFile("windows-x86-crash.dmp"));
    cleanupQueue.push(() => testCtx.cleanup());
    const reportPreview = vi.fn();

    const controller = await minidumpViewer.open({ ...testCtx.context, reportPreview });
    expect(reportPreview).toHaveBeenCalledExactlyOnceWith({ outcome: "success", kind: "structure" });
    expect(testCtx.container.textContent).toContain("崩溃转储");
    expect(testCtx.container.textContent).toContain("ACCESS_VIOLATION");
    expect(testCtx.container.textContent).toContain("c:\\test_app.exe");

    const tab = (label: string) => [...testCtx.container.querySelectorAll("button")]
      .find((button) => button.textContent === label)!;
    const search = testCtx.container.querySelector("input[type='search']") as HTMLInputElement;
    expect(search).not.toBeNull();
    search.value = "system32";
    search.dispatchEvent(new Event("input"));
    expect(testCtx.container.textContent).toContain("kernel32.dll");
    expect(testCtx.container.textContent).not.toContain("test_app.exe");

    search.value = "";
    search.dispatchEvent(new Event("input"));
    tab("异常").click();
    expect(testCtx.container.textContent).toContain("出错线程");
    expect(testCtx.container.textContent).toContain("0x0040429e");

    await controller.dispose();
    await controller.dispose();
    expect(testCtx.container.childElementCount).toBe(0);
    expect(testCtx.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("rejects disguised, truncated, and oversized inputs cleanly", async () => {
    for (const bad of ["disguised-text.dmp", "truncated-header.dmp"]) {
      const ctx = createViewerTestContext(loadExampleFile(bad));
      cleanupQueue.push(() => ctx.cleanup());
      await expect(minidumpViewer.open(ctx.context)).rejects.toMatchObject({ code: "invalid-file" });
      expect(ctx.container.childElementCount).toBe(0);
    }

    // Truncated in the middle of the stream directory.
    const dumpBytes = new Uint8Array(readFileSync(join(examplesDir, "windows-x86-crash.dmp")));
    const truncatedCtx = createViewerTestContext(new File([truncated(dumpBytes, 40).slice().buffer], "short.dmp"));
    cleanupQueue.push(() => truncatedCtx.cleanup());
    await expect(minidumpViewer.open(truncatedCtx.context)).rejects.toMatchObject({ code: "invalid-file" });

    // Oversized file budget
    const oversizedFile = new File(["MDMP"], "huge.dmp");
    Object.defineProperty(oversizedFile, "size", { value: MAX_FILE_BYTES + 1 });
    const limitCtx = createViewerTestContext(oversizedFile);
    cleanupQueue.push(() => limitCtx.cleanup());
    await expect(minidumpViewer.open(limitCtx.context)).rejects.toMatchObject({ code: "resource-limit" });
  });

  it("handles opening and active abort cleanly", async () => {
    const ctx = createViewerTestContext(loadExampleFile("windows-x86-crash.dmp"));
    cleanupQueue.push(() => ctx.cleanup());
    ctx.abortController.abort();
    await expect(minidumpViewer.open(ctx.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(ctx.container.childElementCount).toBe(0);

    const active = createViewerTestContext(loadExampleFile("windows-x86-crash.dmp"));
    cleanupQueue.push(() => active.cleanup());
    await minidumpViewer.open(active.context);
    expect(active.container.childElementCount).toBe(1);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    expect(active.outside.dataset.viewerTestOutside).toBe("untouched");
  });
});
