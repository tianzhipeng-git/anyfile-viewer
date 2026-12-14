import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { buildInstancedScene } from "openskp";
import { zipSync } from "fflate";
import { parseSkpForViewer, validateSkpInput, validateSkpScene } from "./skp";
import { probeMesh3d } from "./probe";
import { loadGltf } from "./gltf";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import { checkTexturePixelBudget } from "./image-budget";

function fixture(name: string) {
  const bytes = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../examples", name));
  return new Uint8Array(bytes).buffer;
}

it.each(["chair-and-table.skp", "chapel-v17.skp", "model-v25.skp"])("parses %s through the actual SKP decoder into a placed scene", async name => {
  const buffer = fixture(name);
  const file = new File([buffer], "model.SKP");
  expect(await probeMesh3d({ file, signal: new AbortController().signal })).toBe(3);
  const { glb, texturesOmitted } = parseSkpForViewer(buffer);
  expect(texturesOmitted).toBe(false);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, new DataView(glb).getUint32(12, true))));
  expect(json.asset.version).toBe("2.0");
  expect(json.meshes.length).toBeGreaterThan(0);
  expect(json.nodes.length).toBeGreaterThan(0);
  expect(json.buffers.every((buffer: { uri?: string }) => !buffer.uri)).toBe(true);
  expect((json.images ?? []).every((image: { uri?: string }) => !image.uri)).toBe(true);
  if (name === "chapel-v17.skp") expect(json.images.length).toBe(3);
});

it("preserves component placement, units and reusable meshes through the rendering adapter", async () => {
  const { glb } = parseSkpForViewer(fixture("chair-and-table.skp"));
  const doc = await loadGltf(glb, { file: new File([], "model.skp"), container: document.createElement("div"), signal: new AbortController().signal, locale: "en", reportProgress() {} });
  try {
    expect(doc.units).toBe("m");
    const stats = inspectObject(doc.root);
    expect(stats.triangles).toBeGreaterThan(0);
    expect(stats.size.x).toBeCloseTo(1.2446, 4);
    expect(stats.size.y).toBeCloseTo(0.8636, 4);
    expect(stats.size.z).toBeCloseTo(0.508, 4);
  } finally { disposeObject(doc.root); }
});

it("rejects renamed and truncated files", async () => {
  const bad = new File(["not a SketchUp model"], "bad.skp");
  expect(await probeMesh3d({ file: bad, signal: new AbortController().signal })).toBe(0);
  expect(() => parseSkpForViewer(fixture("model-v25.skp").slice(0, 100))).toThrow();
  expect(() => parseSkpForViewer(new ArrayBuffer(0))).toThrow();
});

it.each([512, 769])("checks %i MiB declared ZIP expansion before decoding", size => {
  const zip = zipSync({ "model.dat": new Uint8Array([1]) });
  const view = new DataView(zip.buffer);
  for (let i = 0; i < zip.length - 4; i++) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size * 1024 * 1024, true);
  }
  const bytes = new Uint8Array(69 + zip.length);
  bytes.set(new Uint8Array(fixture("model-v25.skp"), 0, 69)); bytes.set(zip, 69);
  if (size === 512) expect(() => validateSkpInput(bytes)).not.toThrow();
  else expect(() => validateSkpInput(bytes)).toThrow(RangeError);
});

it("allows the living-room texture workload and reports actual over-budget pixels", () => {
  expect(() => checkTexturePixelBudget(64_807_075, "en")).not.toThrow();
  expect(() => checkTexturePixelBudget(70_000_000, "en")).toThrow("70,000,000 pixels");
  expect(() => checkTexturePixelBudget(70_000_000, "zh-CN")).toThrow("67,108,864");
});

// Opt-in local regression: never copy a user's private model into the repository.
it.skipIf(!process.env.SKP_TEST_FILE)("opens the supplied large model through SKP and texture preflight", async () => {
  const bytes = new Uint8Array(readFileSync(process.env.SKP_TEST_FILE!));
  const { glb } = parseSkpForViewer(bytes.buffer);
  const view = new DataView(glb);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, view.getUint32(12, true))));
  expect(json.meshes.length).toBeGreaterThan(0);
  const { imagePixels } = await import("./image-budget");
  const start = 28 + view.getUint32(12, true);
  let pixels = 0;
  for (const image of json.images ?? []) {
    const entry = json.bufferViews[image.bufferView];
    pixels += await imagePixels(new Blob([glb.slice(start + (entry.byteOffset ?? 0), start + (entry.byteOffset ?? 0) + entry.byteLength)]));
  }
  checkTexturePixelBudget(pixels, "en");
}, 60_000);

it("permits 5,000 placed instances and rejects excessive instances before generating render buffers", () => {
  const scene = buildInstancedScene(fixture("chair-and-table.skp"));
  scene.sceneHierarchy.children = Array(5_000).fill({ ...scene.sceneHierarchy, children: [] });
  expect(validateSkpScene(scene)).toEqual({ includeTextures: true });
  scene.sceneHierarchy.children = Array(16_385).fill({ ...scene.sceneHierarchy, children: [] });
  expect(() => validateSkpScene(scene)).toThrow(RangeError);
});

it("falls back to untextured geometry instead of failing when textures exceed memory budgets", () => {
  const scene = buildInstancedScene(fixture("chapel-v17.skp"));
  expect(validateSkpScene(scene)).toEqual({ includeTextures: true });
  // Fake a 4096x4096 PNG header repeated 5 times (> 64 Mi decoded pixels).
  const pngHeader = new Uint8Array(24);
  const view = new DataView(pngHeader.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, 4096);
  view.setUint32(20, 4096);
  scene.textures = Array.from({ length: 5 }, (_, index) => ({
    ...scene.textures[0],
    filename: `tex-${index}.png`,
    data: pngHeader,
  }));
  expect(validateSkpScene(scene)).toEqual({ includeTextures: false });
});

it("honors probe cancellation", async () => {
  const controller = new AbortController(); controller.abort();
  await expect(probeMesh3d({ file: new File([], "model.skp"), signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
});
