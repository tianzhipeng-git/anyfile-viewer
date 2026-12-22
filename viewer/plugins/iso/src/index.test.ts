import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createViewerTestContext } from "@anyfile/viewer-test";

import { isoViewer } from "./index";

const examples = join(process.cwd(), "examples");
const sample = (name: string) => new File([readFileSync(join(examples, name))], name);

describe("ISO 9660 viewer", () => {
  it("opens a real image and lists volume metadata and files", async () => {
    const test = createViewerTestContext(sample("sample.iso"));
    const controller = await isoViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("README.TXT");
    expect(text).toContain("subdir/NOTES.TXT");
    expect(text).toContain("DATA.BIN");
    expect(text).toContain("Joliet");
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    test.cleanup();
  });

  it("filters the directory listing by name", async () => {
    const test = createViewerTestContext(sample("sample.iso"));
    const controller = await isoViewer.open(test.context);
    const input = test.container.querySelector<HTMLInputElement>(".anyfile-inspector__filter")!;
    input.value = "notes";
    input.dispatchEvent(new Event("input"));
    const text = test.container.querySelector(".anyfile-iso-viewer")!.textContent ?? "";
    expect(text).toContain("subdir/NOTES.TXT");
    expect(text).not.toContain("README.TXT");
    await controller.dispose();
    test.cleanup();
  });

  it("rejects files that are not ISO 9660 images", async () => {
    const notIso = new File([new TextEncoder().encode("plain text ".repeat(600))], "disguised.iso");
    const test = createViewerTestContext(notIso);
    await expect(isoViewer.open(test.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(test.container.childElementCount).toBe(0);
    test.cleanup();
  });

  it("cancels while opening and while active", async () => {
    const opening = createViewerTestContext(sample("sample.iso"));
    opening.abortController.abort();
    await expect(isoViewer.open(opening.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(opening.container.childElementCount).toBe(0);
    opening.cleanup();

    const active = createViewerTestContext(sample("sample.iso"));
    const controller = await isoViewer.open(active.context);
    expect(active.container.childElementCount).toBe(1);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    await controller.dispose();
    expect(active.container.childElementCount).toBe(0);
    active.cleanup();
  });
});
