import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";

import { hexViewer } from "./index";

const contexts: ViewerTestContext[] = [];

function exampleContext(name: string) {
  const bytes = new Uint8Array(readFileSync(join(__dirname, "../examples", name)));
  const context = createViewerTestContext(new File([bytes], name));
  contexts.push(context);
  return { bytes, context };
}

afterEach(() => {
  for (const context of contexts.splice(0)) context.cleanup();
});

describe("hex real samples", () => {
  it("renders the compiled Python bytecode as hex and ASCII", async () => {
    const { bytes, context } = exampleContext("compiled-module.pyc");
    const controller = await hexViewer.open(context.context);
    const row = context.container.querySelector<HTMLElement>("[data-offset='0']")!;

    const expectedFirstRow = [...bytes.slice(0, 16)]
      .map(byte => byte.toString(16).toUpperCase().padStart(2, "0"))
      .join(" ");
    const renderedHex = row.querySelector(".anyfile-hex-viewer__hex")?.textContent ?? "";
    expect(row.querySelector(".anyfile-hex-viewer__offset")?.textContent).toBe("00000000");
    expect(renderedHex.replace(/\s+/g, " ").trim()).toBe(expectedFirstRow);
    // CPython bytecode contains a CR LF signature at offsets 2-3.
    expect(bytes[2]).toBe(0x0d);
    expect(bytes[3]).toBe(0x0a);
    await controller.dispose();
  });
});
