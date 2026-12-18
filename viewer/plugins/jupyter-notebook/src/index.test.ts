import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, expectPreviewReported, type ViewerTestContext } from "@anyfile/viewer-test";
import { validateManifest } from "@anyfile/viewer-protocol";

import { jupyterNotebookViewer } from "./index";
import { jupyterNotebookManifest } from "./manifest";
import { MAX_NOTEBOOK_BYTES } from "./parser";

const contexts: ViewerTestContext[] = [];
afterEach(() => { for (const context of contexts.splice(0)) context.cleanup(); });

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

  it("renders notebook metadata, cell sources and text outputs, hiding images", async () => {
    const test = context(notebook([
      { cell_type: "markdown", metadata: {}, source: "# Title\nhello" },
      { cell_type: "code", execution_count: 3, metadata: {}, source: "print(1)", outputs: [
        { output_type: "stream", name: "stdout", text: "1\n" },
        { output_type: "execute_result", execution_count: 3, metadata: {}, data: { "text/plain": "42" } },
      ] },
      { cell_type: "code", execution_count: 4, metadata: {}, source: "plot()", outputs: [
        { output_type: "display_data", metadata: {}, data: { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure>" } },
        { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["Traceback", "ValueError: bad"] },
      ] },
    ]));
    const controller = await jupyterNotebookViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("nbformat");
    expect(text).toContain("python3");
    expect(text).toContain("# Title");
    expect(text).toContain("print(1)");
    expect(text).toContain("42");
    expect(text).toContain("ValueError: bad");
    expect(text).toContain("PNG image");
    expect(text).not.toContain("iVBORw0KGgo=");
    expectPreviewReported(test, ["structure"]);
    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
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
    const controller = await jupyterNotebookViewer.open(test.context);
    expect(test.container.textContent).toContain("Hello from the sample notebook!");
    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
    await controller.dispose();
  });
});
