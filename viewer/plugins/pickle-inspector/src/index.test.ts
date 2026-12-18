import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, expectPreviewReported, type ViewerTestContext } from "@anyfile/viewer-test";
import { validateManifest } from "@anyfile/viewer-protocol";

import { pickleInspectorViewer } from "./index";
import { pickleInspectorManifest } from "./manifest";
import { MAX_PICKLE_BYTES } from "./parser";

const contexts: ViewerTestContext[] = [];
afterEach(() => { for (const context of contexts.splice(0)) context.cleanup(); });

function sample(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(readFileSync(join(process.cwd(), "examples", name)));
}

function context(bytes: Uint8Array<ArrayBuffer> | string, name = "sample.pkl") {
  const result = createViewerTestContext(new File([bytes], name));
  contexts.push(result);
  return { ...result, context: { ...result.context, locale: "en" as const } };
}

describe("pickle inspector viewer", () => {
  it("publishes a valid manifest", () => expect(() => validateManifest(pickleInspectorManifest)).not.toThrow());

  it("renders a protocol 4 pickle with its opcodes and summary", async () => {
    const test = context(sample("greeting.pkl"), "greeting.pkl");
    const controller = await pickleInspectorViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("protocol 4");
    expect(text).toContain("SHORT_BINUNICODE");
    expect(text).toContain("Anyfile");
    expect(text).toContain("Python pickle stream");
    expectPreviewReported(test, ["structure"]);
    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
  });

  it("flags suspicious global references without running them", async () => {
    const test = context(sample("suspicious.pkl"), "suspicious.pkl");
    const controller = await pickleInspectorViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("suspicious");
    expect(text).toContain("posix");
    expect(text).toContain("system");
    expect(text).toContain("Suspicious references");
    await controller.dispose();
  });

  it("describes a PyTorch ZIP checkpoint and its archive entries", async () => {
    const test = context(sample("tensors.pt"), "tensors.pt");
    const controller = await pickleInspectorViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("ZIP checkpoint");
    expect(text).toContain("tensors/data.pkl");
    expect(text).toContain("torch._utils");
    expect(text).toContain("_rebuild_tensor_v2");
    expect(text).toContain("Tensor rebuild calls");
    expectPreviewReported(test, ["structure"]);
    await controller.dispose();
  });

  it("rejects a file that is not a pickle and a file over the 256 MiB limit", async () => {
    await expect(pickleInspectorViewer.open(context("not a pickle file at all.").context)).rejects.toMatchObject({ code: "invalid-file" });

    expect(MAX_PICKLE_BYTES).toBe(256 * 1024 * 1024);
    const slice = vi.fn().mockReturnValue({ arrayBuffer: async () => Uint8Array.of(0x80, 0x04).buffer });
    const tooLarge = { name: "huge.pkl", size: MAX_PICKLE_BYTES + 1, slice } as unknown as File;
    const test = createViewerTestContext(tooLarge);
    contexts.push(test);
    await expect(pickleInspectorViewer.open(test.context)).rejects.toMatchObject({ code: "resource-limit" });
  });

  it("cleans up on abort", async () => {
    const test = context(sample("greeting.pkl"), "greeting.pkl");
    await pickleInspectorViewer.open(test.context);
    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
  });
});
