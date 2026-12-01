import { expect, it, vi } from "vitest";
import type { OpenViewerContext } from "@anyfile/viewer-protocol";
import { print3dViewer } from "./index";

vi.mock("@anyfile/rendering-3d", () => ({
  create3dViewer: vi.fn(() => ({ dispose: vi.fn() })),
  disposeObject: vi.fn(),
}));

const sampleAmf = '<amf unit="millimeter"><object id="1"><mesh><vertices><vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex></vertices><volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>';

function context(name: string, size: number, locale: OpenViewerContext["locale"] = "en") {
  const arrayBuffer = vi.fn(async () => new TextEncoder().encode(sampleAmf).buffer);
  const slice = vi.fn(() => { throw new Error("slice should not be called"); });
  return {
    file: { name, size, arrayBuffer, slice } as unknown as File,
    container: document.createElement("div"),
    signal: new AbortController().signal,
    locale,
    reportProgress: vi.fn(),
    reportPreview: vi.fn(),
  } satisfies OpenViewerContext;
}

it("opens AMF at the 128 MiB limit", async () => {
  const ctx = context("part.amf", 128 * 1024 * 1024);
  const viewer = await print3dViewer.open(ctx);
  expect(ctx.file.arrayBuffer).toHaveBeenCalledOnce();
  await viewer.dispose();
  await viewer.dispose();
});

it.each([
  ["part.amf", 128],
  ["part.3mf", 128],
])("rejects oversized %s before reading", async (name, limit) => {
  const ctx = context(name, limit * 1024 * 1024 + 1, "en");
  await expect(print3dViewer.open(ctx)).rejects.toMatchObject({
    code: "resource-limit",
    message: `The model file exceeds the ${limit} MiB input limit.`,
  });
  expect(ctx.file.arrayBuffer).not.toHaveBeenCalled();
  expect(ctx.file.slice).not.toHaveBeenCalled();
  expect(ctx.reportPreview).not.toHaveBeenCalled();
});

it.each([
  ["part.amf", 128],
  ["part.3mf", 128],
])("localizes oversized %s error in zh-CN", async (name, limit) => {
  const ctx = context(name, limit * 1024 * 1024 + 1, "zh-CN");
  await expect(print3dViewer.open(ctx)).rejects.toMatchObject({
    code: "resource-limit",
    message: `模型文件超过 ${limit} MiB 输入上限。`,
  });
  expect(ctx.file.arrayBuffer).not.toHaveBeenCalled();
  expect(ctx.file.slice).not.toHaveBeenCalled();
});
