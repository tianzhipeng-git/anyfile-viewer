import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createViewerTestContext, expectPreviewReported } from "@anyfile/viewer-test";

import { selfDescribingBinaryViewer } from "./index";

const examples = join(process.cwd(), "examples");
const sample = (name: string) => new File([readFileSync(join(examples, name))], name);

describe("self-describing binary viewer", () => {
  it("opens a real BSON document and shows its fields", async () => {
    const test = createViewerTestContext(sample("sample.bson"));
    const controller = await selfDescribingBinaryViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("anyfile-demo");
    expect(text).toContain("tags");
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
    expectPreviewReported(test, ["structure"]);
    test.cleanup();
  });

  it("opens a real CBOR document", async () => {
    const test = createViewerTestContext(sample("sample.cbor"));
    const controller = await selfDescribingBinaryViewer.open(test.context);
    expect(test.container.textContent ?? "").toContain("anyfile-demo");
    await controller.dispose();
    test.cleanup();
  });

  it("opens a real MessagePack document", async () => {
    const test = createViewerTestContext(sample("sample.msgpack"));
    const controller = await selfDescribingBinaryViewer.open(test.context);
    expect(test.container.textContent ?? "").toContain("anyfile-demo");
    await controller.dispose();
    test.cleanup();
  });

  it("filters the tree by key", async () => {
    const test = createViewerTestContext(sample("sample.bson"));
    const controller = await selfDescribingBinaryViewer.open(test.context);
    const input = test.container.querySelector<HTMLInputElement>(".anyfile-inspector__filter")!;
    input.value = "nested";
    input.dispatchEvent(new Event("input"));
    const tree = test.container.querySelector(".anyfile-sdb-viewer")!.textContent ?? "";
    expect(tree).toContain("nested");
    expect(tree).not.toContain("anyfile-demo");
    await controller.dispose();
    test.cleanup();
  });

  it("rejects corrupted input with invalid-file", async () => {
    const broken = new File([new Uint8Array(readFileSync(join(examples, "sample.msgpack"))).slice(0, 6)], "broken.msgpack");
    const test = createViewerTestContext(broken);
    await expect(selfDescribingBinaryViewer.open(test.context)).rejects.toMatchObject({ code: "invalid-file" });
    expect(test.container.childElementCount).toBe(0);
    test.cleanup();
  });

  it("cancels while opening and while active", async () => {
    const opening = createViewerTestContext(sample("sample.bson"));
    opening.abortController.abort();
    await expect(selfDescribingBinaryViewer.open(opening.context)).rejects.toMatchObject({ name: "AbortError" });
    expect(opening.container.childElementCount).toBe(0);
    opening.cleanup();

    const active = createViewerTestContext(sample("sample.cbor"));
    const controller = await selfDescribingBinaryViewer.open(active.context);
    expect(active.container.childElementCount).toBe(1);
    active.abortController.abort();
    expect(active.container.childElementCount).toBe(0);
    await controller.dispose();
    active.cleanup();
  });
});
