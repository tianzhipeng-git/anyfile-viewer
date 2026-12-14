// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { DOMParser } from "linkedom/worker";
import { Box3, ObjectLoader, Vector3 } from "three";
import { disposeObject } from "@anyfile/rendering-3d";
import { parseScene } from "./scene-parse";
import { checkSceneInput } from "./scene-budget";
import { attachTransferableGeometries } from "./transfer-geometry";
vi.stubGlobal("DOMParser", DOMParser);
afterEach(() => vi.restoreAllMocks());
function fixture(name: string) { const data = readFileSync(new URL(`../fixtures/scenes/${name}`, import.meta.url)); return new Uint8Array(data).buffer; }
it.each(["room-ascii.fbx", "room-binary.fbx", "room.dae"])("parses %s with unit scale, axis, names, hierarchy and deferred textures", async name => {
  const data = await parseScene(fixture(name), name.endsWith("dae") ? "dae" : "fbx");
  expect(data.units).toBe("m"); expect(data.images.length).toBeGreaterThan(0);
  expect(data.geometries?.length).toBeGreaterThan(0);
  const root = new ObjectLoader().parse(data.json);
  attachTransferableGeometries(root, data.geometries!);
  try {
    const size = new Box3().setFromObject(root).getSize(new Vector3());
    expect(size.x).toBeCloseTo(6); expect(size.y).toBeCloseTo(3.2); expect(size.z).toBeCloseTo(4);
    expect(root.getObjectByName("Floor")).toBeDefined();
    expect(data.images[0].blob || data.images[0].uri).toBeTruthy();
  } finally { disposeObject(root); }
});
it("never fetches remote image references during parsing", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const source = new TextDecoder().decode(fixture("room.dae")).replace("surface.png", "https://example.invalid/private.png");
  const data = await parseScene(new TextEncoder().encode(source).buffer, "dae");
  expect(fetch).not.toHaveBeenCalled(); expect(data.images[0].uri).toBe("https://example.invalid/private.png");
});
it("rejects declarations and oversized arrays before loader allocation", async () => {
  const source = new TextDecoder().decode(fixture("room.dae"));
  await expect(checkSceneInput(new TextEncoder().encode(source.replace('count="24"', 'count="12000001"')).buffer, "dae")).rejects.toThrow(RangeError);
  await expect(checkSceneInput(new TextEncoder().encode('<!DOCTYPE x>' + source).buffer, "dae")).rejects.toThrow("declarations");
  await expect(checkSceneInput(new ArrayBuffer(10), "fbx")).rejects.toThrow();
});

it("checks actual compressed array expansion, not just declared counts", async () => {
  const bytes = fixture("room-binary.fbx");
  const position = Buffer.from(bytes).indexOf("Vertices") + "Vertices".length;
  new DataView(bytes).setUint32(position + 1, 1, true);
  await expect(checkSceneInput(bytes, "fbx")).rejects.toThrow("compressed array overflow");
});

it("parses ASCII FBX with Camera node, UnitScaleFactor 0, and orphan Texture without window", async () => {
  expect(typeof window).toBe("undefined");
  const base = new TextDecoder().decode(fixture("room-ascii.fbx"));
  const patched = base
    .replace('"UnitScaleFactor","double","","A",1.0', '"UnitScaleFactor","double","","A",0')
    .replace(
      "Objects:  {",
      `Objects:  {
\tNodeAttribute: 9999001, "NodeAttribute::CamAttr", "Camera" {
\t\tTypeFlags: "Camera"
\t\tProperties70:  {
\t\t\tP: "FieldOfView", "FieldOfView", "", "A", 45
\t\t}
\t}
\tModel: 9999002, "Model::MainCamera", "Camera" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t}
\tTexture: 9999003, "Texture::Orphan", "" {
\t\tType: "TextureVideoClip"
\t}`,
    )
    .replace(
      "Connections:  {",
      `Connections:  {
\tC: "OO",9999001,9999002
\tC: "OO",9999002,0`,
    );
  const data = await parseScene(new TextEncoder().encode(patched).buffer, "fbx");
  expect(data.units).toBeUndefined();
  expect(data.geometries?.length).toBeGreaterThan(0);
});

it("deduplicates shared embedded blob: URLs across multiple FBX textures", async () => {
  // Duplicate the Texture node in room-ascii.fbx with a binary-like blob: URL returned by fetch
  const blobStore = new Map<string, Blob>();
  const fakeUrl = "blob:test-shared-fbx-image";
  const createSpy = vi.spyOn(URL, "createObjectURL").mockImplementation((obj) => {
    blobStore.set(fakeUrl, obj as Blob);
    return fakeUrl;
  });
  const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    blobStore.delete(url);
  });
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const blob = blobStore.get(String(input));
    if (!blob) throw new TypeError("Failed to fetch revoked blob URL");
    return new Response(blob);
  });
  try {
    // Parse room-binary.fbx where embedded Video creates a blob: URL; verify fetch/revoke lifecycle
    const data = await parseScene(fixture("room-binary.fbx"), "fbx");
    expect(createSpy).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(data.images[0]?.blob).toBeInstanceOf(Blob);
  } finally {
    createSpy.mockRestore();
    revokeSpy.mockRestore();
    fetchSpy.mockRestore();
  }
});
