import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, expectPreviewReported, type ViewerTestContext } from "@anyfile/viewer-test";
import { validateManifest } from "@anyfile/viewer-protocol";

import { jupyterNotebookViewer } from "./index";
import { jupyterNotebookManifest } from "./manifest";
import { MAX_NOTEBOOK_BYTES } from "./parser";

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";

const contexts: ViewerTestContext[] = [];
afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
  vi.restoreAllMocks();
});

function context(value: unknown, name = "demo.ipynb") {
  const content = typeof value === "string" ? value : JSON.stringify(value);
  const result = createViewerTestContext(new File([content], name));
  contexts.push(result);
  return result;
}

function notebook(cells: unknown[]) {
  return { nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { name: "python3", language: "python" } }, cells };
}

describe("jupyter notebook viewer", () => {
  it("publishes a valid manifest", () => expect(() => validateManifest(jupyterNotebookManifest)).not.toThrow());

  it("renders metadata, cell sources, text outputs, PNG/JPEG images and sanitized SVGs", async () => {
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const url = `blob:mock-${createdUrls.length + 1}-${blob instanceof Blob ? blob.type : "media"}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    const dirtySvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" onload="alert(1)">',
      "<script>alert(1)</script>",
      '<rect width="40" height="20" fill="#2563eb"/>',
      "</svg>",
    ].join("");

    const test = context(notebook([
      { cell_type: "markdown", metadata: {}, source: "# Title\nhello" },
      { cell_type: "code", execution_count: 3, metadata: {}, source: "print(1)", outputs: [
        { output_type: "stream", name: "stdout", text: "1\n" },
        { output_type: "execute_result", execution_count: 3, metadata: {}, data: { "text/plain": "42" } },
      ] },
      { cell_type: "code", execution_count: 4, metadata: {}, source: "plot()", outputs: [
        { output_type: "display_data", metadata: {}, data: { "image/png": PNG_1X1_BASE64, "text/plain": "<Figure>" } },
        { output_type: "display_data", metadata: {}, data: { "image/svg+xml": dirtySvg } },
        { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["Traceback", "ValueError: bad"] },
      ] },
    ]));

    const controller = await jupyterNotebookViewer.open({ ...test.context, locale: "en" });
    const text = test.container.textContent ?? "";
    expect(text).toContain("nbformat");
    expect(text).toContain("python3");
    expect(text).toContain("# Title");
    expect(text).toContain("print(1)");
    expect(text).toContain("42");
    expect(text).toContain("ValueError: bad");
    expect(text).toContain("PNG image");
    expect(text).toContain("SVG image");
    expect(text).toContain("unsafe SVG item(s) removed");
    expect(text).not.toContain(PNG_1X1_BASE64);

    const imgs = Array.from(test.container.querySelectorAll("img"));
    expect(imgs).toHaveLength(2);
    expect(imgs[0]?.getAttribute("src")).toContain("image/png");
    expect(imgs[1]?.getAttribute("src")).toContain("image/svg+xml");
    expect(createdUrls).toHaveLength(2);

    expectPreviewReported(test, ["structure"]);
    await controller.dispose();
    await controller.dispose();
    expect(revokedUrls).toEqual(createdUrls);
    expect(test.container.childElementCount).toBe(0);
  });

  it("falls back to safe placeholders for malformed base64 and rejected SVG doctypes", async () => {
    const test = context(notebook([
      {
        cell_type: "code",
        execution_count: 1,
        metadata: {},
        source: "broken()",
        outputs: [
          { output_type: "display_data", metadata: {}, data: { "image/png": "!!!not-base64!!!" } },
          {
            output_type: "display_data",
            metadata: {},
            data: { "image/svg+xml": '<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"/>' },
          },
        ],
      },
    ]));

    const controller = await jupyterNotebookViewer.open({ ...test.context, locale: "en" });
    expect(test.container.querySelectorAll("img")).toHaveLength(0);
    expect(test.container.textContent).toContain("could not be decoded safely");
    await controller.dispose();
  });

  it("rejects damaged JSON, a missing cells array and an unsupported nbformat", async () => {
    await expect(jupyterNotebookViewer.open(context("{").context)).rejects.toMatchObject({ code: "invalid-file" });
    await expect(jupyterNotebookViewer.open(context({ nbformat: 4 }).context)).rejects.toMatchObject({ code: "invalid-file" });
    await expect(jupyterNotebookViewer.open(context({ nbformat: 2, cells: [] }).context)).rejects.toMatchObject({ code: "invalid-file" });
  });

  it("rejects a notebook over the 128 MiB limit before reading", async () => {
    expect(MAX_NOTEBOOK_BYTES).toBe(128 * 1024 * 1024);
    const slice = vi.fn();
    const tooLarge = { name: "huge.ipynb", size: MAX_NOTEBOOK_BYTES + 1, slice } as unknown as File;
    const test = createViewerTestContext(tooLarge);
    contexts.push(test);
    await expect(jupyterNotebookViewer.open(test.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(slice).not.toHaveBeenCalled();
  });

  it("opens the committed sample and cleans active content on cancellation", async () => {
    const sample = readFileSync(join(process.cwd(), "examples", "demo.ipynb"), "utf8");
    const test = context(sample, "demo.ipynb");
    const controller = await jupyterNotebookViewer.open({ ...test.context, locale: "en" });
    expect(test.container.textContent).toContain("Hello from the sample notebook!");
    expect(test.container.querySelectorAll("img")).toHaveLength(1);
    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
    await controller.dispose();
  });
});
