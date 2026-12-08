import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateManifest, type Locale } from "@anyfile/viewer-protocol";
import { createDeferredFile, createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";

import { mboxViewer } from "./index";
import { mboxManifest } from "./manifest";
import { MAX_ARCHIVE_BYTES } from "./parse";

const SAMPLE = readFileSync(resolve(process.cwd(), "examples/mailbox.mbox"));
const contexts: ViewerTestContext[] = [];

function contextFor(bytes: Uint8Array = SAMPLE, locale: Locale = "zh-CN", name = "mailbox.mbox") {
  const test = createViewerTestContext(new File([new Uint8Array(bytes)], name, { type: "application/mbox" }));
  contexts.push(test);
  return { ...test, context: { ...test.context, locale } };
}

afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
});

describe("MBOX viewer", () => {
  it("publishes a valid mbox manifest", () => {
    expect(() => validateManifest(mboxManifest)).not.toThrow();
    expect(mboxManifest.formats[0].extensions).toEqual([".mbox"]);
    expect(mboxManifest.id).toBe("mbox-archive");
  });

  it("indexes messages and shows sender, subject and attachments", async () => {
    const test = contextFor();
    const directRead = vi.spyOn(test.context.file, "arrayBuffer");
    const controller = await mboxViewer.open(test.context);

    expect(test.container.textContent).toContain("3 邮件");
    expect(test.container.textContent).toContain("Project kickoff notes");
    expect(test.container.textContent).toContain("Quarterly checklist attached");
    expect(test.container.querySelectorAll(".anyfile-mbox-viewer__row")).toHaveLength(3);
    expect(directRead).not.toHaveBeenCalled();
    expect(test.progress.at(-1)?.stage).toBe("ready");

    // First message is selected by default; body and headers are shown.
    await vi.waitFor(() => expect(test.container.textContent).toContain("Here are the notes from today's kickoff"));

    // Selecting the attachment message surfaces the attachment list.
    test.container.querySelectorAll<HTMLElement>(".anyfile-mbox-viewer__row")[2].click();
    await vi.waitFor(() => expect(test.container.textContent).toContain("checklist.txt"));


    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expect(test.outside.dataset.viewerTestOutside).toBe("untouched");
  });

  it("filters messages by subject", async () => {
    const test = contextFor();
    const controller = await mboxViewer.open(test.context);
    const filter = test.container.querySelector<HTMLInputElement>("[data-mbox-filter]")!;
    filter.value = "quarterly";
    filter.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(test.container.querySelectorAll(".anyfile-mbox-viewer__row")).toHaveLength(1));
    await controller.dispose();
  });

  it("rejects oversized archives before reading", async () => {
    expect(MAX_ARCHIVE_BYTES).toBe(512 * 1024 * 1024);
    const slice = vi.fn();
    const oversized = { name: "huge.mbox", size: MAX_ARCHIVE_BYTES + 1, slice } as unknown as File;
    const test = createViewerTestContext(oversized);
    contexts.push(test);
    await expect(mboxViewer.open({ ...test.context, locale: "en" })).rejects.toMatchObject({
      code: "resource-limit",
      message: expect.stringContaining("512 MiB"),
    });
    expect(slice).not.toHaveBeenCalled();
  });

  it("rejects files without mbox separators", async () => {
    await expect(mboxViewer.open(contextFor(new TextEncoder().encode("just some text\nno mailbox here")).context))
      .rejects.toMatchObject({ code: "invalid-file" });
  });

  it("cancels a pending open", async () => {
    const deferred = createDeferredFile("pending.mbox", 4096);
    const test = createViewerTestContext(deferred.file);
    contexts.push(test);
    const opening = mboxViewer.open(test.context);
    test.abortController.abort();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    expect(test.container.childElementCount).toBe(0);
  });
});
