import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, expectPreviewReported, type ViewerTestContext } from "@anyfile/viewer-test";
import { validateManifest } from "@anyfile/viewer-protocol";

import { ofxStatementViewer } from "./index";
import { ofxStatementManifest } from "./manifest";
import { MAX_OFX_BYTES } from "./parser";

const contexts: ViewerTestContext[] = [];
afterEach(() => { for (const context of contexts.splice(0)) context.cleanup(); });

function sample(name: string): string {
  return readFileSync(join(process.cwd(), "examples", name), "utf8");
}

function context(content: string, name = "statement.ofx") {
  const result = createViewerTestContext(new File([content], name));
  contexts.push(result);
  return { ...result, context: { ...result.context, locale: "en" as const } };
}

describe("ofx statement viewer", () => {
  it("publishes a valid manifest", () => expect(() => validateManifest(ofxStatementManifest)).not.toThrow());

  it("renders a checking statement with balances and transactions", async () => {
    const test = context(sample("checking.ofx"), "checking.ofx");
    const controller = await ofxStatementViewer.open(test.context);
    const text = test.container.textContent ?? "";
    expect(text).toContain("Statement 1");
    expect(text).toContain("bank");
    expect(text).toContain("1452687~7");
    expect(text).toContain("CHECKING");
    expect(text).toContain("100.99");
    expect(text).toContain("75.99");
    expect(text).toContain("DIVIDEND EARNED");
    expect(text).toContain("-34.51");
    expect(text).toContain("2011-03-31");
    expect(text).toContain("0000486");
    expectPreviewReported(test, ["structure"]);
    await controller.dispose();
    await controller.dispose();
    expect(test.container.childElementCount).toBe(0);
  });

  it("renders credit card and multiple statements", async () => {
    const card = context(sample("credit-card.ofx"), "credit-card.ofx");
    const cardController = await ofxStatementViewer.open(card.context);
    const cardText = card.container.textContent ?? "";
    expect(cardText).toContain("credit-card");
    expect(cardText).toContain("1234123412341234");
    expect(cardText).toContain("AUD");
    expect(cardText).toContain("-5.50");
    await cardController.dispose();

    const multiple = context(sample("multiple-accounts.ofx"), "multiple-accounts.ofx");
    const multipleController = await ofxStatementViewer.open(multiple.context);
    const multipleText = multiple.container.textContent ?? "";
    expect(multipleText).toContain("Statement 1");
    expect(multipleText).toContain("Statement 2");
    expect(multipleText).toContain("9100");
    expect(multipleText).toContain("9200");
    expect(multipleText).toContain("222");
    await multipleController.dispose();
  });

  it("shows a warning for error statuses and an empty notice when there are no statements", async () => {
    const broken = context(sample("statement-error.ofx"), "statement-error.ofx");
    const controller = await ofxStatementViewer.open(broken.context);
    expect(broken.container.textContent).toContain("Status 2000 (ERROR): General Server Error");
    expect(broken.container.textContent).toContain("no account statements");
    await controller.dispose();

    const empty = context("<OFX></OFX>", "empty.ofx");
    await ofxStatementViewer.open(empty.context);
    expect(empty.container.textContent).toContain("no account statements");
  });

  it("rejects a file without an OFX root and a file over the 128 MiB limit", async () => {
    await expect(ofxStatementViewer.open(context("not an ofx file").context)).rejects.toMatchObject({ code: "invalid-file" });

    expect(MAX_OFX_BYTES).toBe(128 * 1024 * 1024);
    const slice = vi.fn();
    const tooLarge = { name: "huge.ofx", size: MAX_OFX_BYTES + 1, slice } as unknown as File;
    const test = createViewerTestContext(tooLarge);
    contexts.push(test);
    await expect(ofxStatementViewer.open(test.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(slice).not.toHaveBeenCalled();
  });

  it("cleans up on abort and handles the committed sample", async () => {
    const test = context(sample("checking.ofx"), "checking.ofx");
    await ofxStatementViewer.open(test.context);
    test.abortController.abort();
    expect(test.container.childElementCount).toBe(0);
  });
});
