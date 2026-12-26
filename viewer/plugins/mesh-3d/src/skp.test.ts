import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { buildInstancedScene } from "openskp";
import { zipSync } from "fflate";
import { InstancedMesh } from "three";
import {
  collectSkpTransferables,
  convertInstancedScene,
  isSkpLimitErrorMessage,
  parseSkpForViewer,
  validateSkpInput,
  validateSkpScene,
} from "./skp";
import { buildSkpDocument } from "./skp-adapter";
import { probeMesh3d } from "./probe";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import { checkTexturePixelBudget, imagePixelsFromBytes } from "./image-budget";

function fixture(name: string) {
  const bytes = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../examples", name));
  return new Uint8Array(bytes).buffer;
}

function makeContext() {
  return {
    file: new File([], "model.skp"),
    container: document.createElement("div"),
    signal: new AbortController().signal,
    locale: "en" as const,
    reportProgress() {},
  };
}

it.each(["chair-and-table.skp", "chapel-v17.skp", "model-v25.skp"])("parses %s directly into a transferable instanced scene", async name => {
  const buffer = fixture(name);
  const file = new File([buffer], "model.SKP");
  expect(await probeMesh3d({ file, signal: new AbortController().signal })).toBe(3);
  const scene = parseSkpForViewer(buffer);
  expect(scene.texturesOmitted).toBe(false);
  expect(scene.resources.length).toBeGreaterThan(0);
  expect(scene.materials.length).toBeGreaterThan(0);
  expect(collectSkpTransferables(scene).length).toBeGreaterThan(0);
  if (name === "chapel-v17.skp") expect(scene.textures.length).toBe(3);
});

it("preserves component placement, units and reusable meshes through the direct SKP adapter", async () => {
  const scene = parseSkpForViewer(fixture("chair-and-table.skp"));
  const doc = await buildSkpDocument(scene, makeContext());
  try {
    expect(doc.units).toBe("m");
    const stats = inspectObject(doc.root);
    expect(stats.triangles).toBeGreaterThan(0);
    expect(stats.size.x).toBeCloseTo(1.2446, 4);
    expect(stats.size.y).toBeCloseTo(0.8636, 4);
    expect(stats.size.z).toBeCloseTo(0.508, 4);
  } finally { disposeObject(doc.root); }
});

it("collapses 25,000 repeated instances into InstancedMesh draw calls and rejects >100,000 nodes", async () => {
  const raw = buildInstancedScene(fixture("chair-and-table.skp"));
  const placedChild = raw.sceneHierarchy.children.find((child) => child.meshResourceId) ?? raw.sceneHierarchy.children[0];
  raw.sceneHierarchy.children = Array.from({ length: 25_000 }, (_, i) => ({
    ...placedChild,
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i % 100) * 2, 0, Math.floor(i / 100) * 2, 1],
    children: [],
  }));
  expect(validateSkpScene(raw)).toEqual({ includeTextures: true });
  const parsed = convertInstancedScene(raw, true);
  const doc = await buildSkpDocument(parsed, makeContext());
  try {
    let instancedCount = 0;
    doc.root.traverse((obj) => { if (obj instanceof InstancedMesh) instancedCount++; });
    expect(instancedCount).toBeGreaterThan(0);
    const stats = inspectObject(doc.root);
    expect(stats.draws).toBeLessThan(100);
  } finally { disposeObject(doc.root); }

  raw.sceneHierarchy.children = Array(100_001).fill({ ...placedChild, children: [] });
  expect(() => validateSkpScene(raw)).toThrow(RangeError);
});

it("handles mirrored (negative-determinant) component placements accurately", async () => {
  const raw = buildInstancedScene(fixture("chair-and-table.skp"));
  const placed = raw.sceneHierarchy.children.find((child) => child.meshResourceId) ?? raw.sceneHierarchy.children[0];
  raw.sceneHierarchy.children = [
    { ...placed, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], children: [] },
    { ...placed, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1], children: [] },
    { ...placed, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1], children: [] },
  ];
  const parsed = convertInstancedScene(raw, true);
  const res = parsed.resources.find((r) => r.mirroredMatrices && r.mirroredMatrices.length === 32);
  expect(res).toBeDefined();
  const doc = await buildSkpDocument(parsed, makeContext());
  try {
    const stats = inspectObject(doc.root);
    expect(stats.size.x).toBeGreaterThan(19);
  } finally { disposeObject(doc.root); }
});

it("rejects renamed and truncated files", async () => {
  const bad = new File(["not a SketchUp model"], "bad.skp");
  expect(await probeMesh3d({ file: bad, signal: new AbortController().signal })).toBe(0);
  expect(() => parseSkpForViewer(fixture("model-v25.skp").slice(0, 100))).toThrow();
  expect(() => parseSkpForViewer(new ArrayBuffer(0))).toThrow();
});

it("accepts embedded ZIP starting beyond 256 bytes in the SKP header", () => {
  const zip = zipSync({ "model.dat": new Uint8Array([1]) });
  const bytes = new Uint8Array(512 + zip.length);
  bytes.set(new Uint8Array(fixture("model-v25.skp"), 0, 64));
  bytes.set(zip, 512);
  expect(() => validateSkpInput(bytes)).not.toThrow();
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

it("classifies OpenSKP safety ceiling and decompression bomb errors as resource limits", () => {
  expect(isSkpLimitErrorMessage("ZIP entry 'model.dat' declares an implausible compression ratio - likely a decompression bomb")).toBe(true);
  expect(isSkpLimitErrorMessage("ZIP entry 'model.dat' exceeds the 17179869184-byte safety ceiling")).toBe(true);
  expect(isSkpLimitErrorMessage("Not a valid SketchUp file")).toBe(false);
});

it("allows the living-room texture workload and reports actual over-budget pixels", () => {
  expect(() => checkTexturePixelBudget(64_807_075, "en")).not.toThrow();
  expect(() => checkTexturePixelBudget(70_000_000, "en")).toThrow("70,000,000 pixels");
  expect(() => checkTexturePixelBudget(70_000_000, "zh-CN")).toThrow("67,108,864");
});

// Opt-in local regression: never copy a user's private model into the repository.
it.skipIf(!process.env.SKP_TEST_FILE)("opens the supplied large model through SKP and texture preflight", async () => {
  const bytes = new Uint8Array(readFileSync(process.env.SKP_TEST_FILE!));
  const scene = parseSkpForViewer(bytes.buffer);
  expect(scene.resources.length).toBeGreaterThan(0);
  let pixels = 0;
  for (const tex of scene.textures) {
    pixels += imagePixelsFromBytes(tex.data.subarray(0, 256 * 1024));
  }
  checkTexturePixelBudget(pixels, "en");
}, 60_000);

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
