import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { Mesh } from "three";
import { describe, expect, it } from "vitest";
import { ViewerError } from "@anyfile/viewer-protocol";
import { assertProbeBoundedReads, assertReadsWithin, createTrackedFile } from "@anyfile/viewer-test";
import { probeScene3d } from "./probe";
import { parseSplatBytes, parseSpzBlob, parseSpzPayload } from "./splat-parser";
import { SCENE_3D_LIMITS } from "./types";
import { composeUsdScene } from "./usd-composer";
import { parseUsdBytes } from "./usd-parser";

function readExample(name: string): Uint8Array<ArrayBuffer> {
  const buf = readFileSync(`examples/${name}`);
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
}

describe("scene-3d probe & parsers", () => {
  it("probes real USDA, USDZ, SPLAT, and SPZ examples at level 3 with bounded reads", async () => {
    for (const name of ["cube-scene.usda", "prism-scene.usdz", "color-cloud.splat", "color-cloud.spz"]) {
      const bytes = readExample(name);
      const tracked = createTrackedFile(bytes, name);
      const level = await probeScene3d({ file: tracked.file, signal: new AbortController().signal });
      expect(level, name).toBe(3);
      assertReadsWithin(tracked.reads, [{ start: 0, end: 64 * 1024 }]);
    }
  });

  it("enforces bounded reads on 512 MiB oversized virtual files", async () => {
    const usdzRes = await assertProbeBoundedReads(probeScene3d, "oversized.usdz", {
      seedBytes: readExample("prism-scene.usdz"),
    });
    const spzRes = await assertProbeBoundedReads(probeScene3d, "oversized.spz", {
      seedBytes: readExample("color-cloud.spz"),
    });
    const splatRes = await assertProbeBoundedReads(probeScene3d, "oversized.splat", {
      seedBytes: readExample("color-cloud.splat"),
    });
    expect(usdzRes.supportLevel).toBe(3);
    expect(spzRes.supportLevel).toBe(3);
    expect(splatRes.supportLevel).toBe(3);
  });

  it("rejects disguised, truncated, and non-matching files in probe", async () => {
    const controller = new AbortController();
    const cases: Array<[string, Uint8Array<ArrayBuffer>]> = [
      ["disguised.usdz", new Uint8Array(Buffer.from("not a zip file at all"))],
      ["disguised.usda", new Uint8Array(Buffer.from("plain text without usda header"))],
      ["disguised.spz", new Uint8Array(gzipSync(Buffer.from("not an ngsp header payload")))],
      ["disguised.splat", new Uint8Array(Buffer.from("not a multiple of 32 bytes"))],
      ["empty.usdz", new Uint8Array(0)],
    ];
    for (const [name, bytes] of cases) {
      const file = new File([bytes], name);
      expect(await probeScene3d({ file, signal: controller.signal }), name).toBe(0);
    }
  });

  it("parses and composes cube-scene.usda with expected geometry and material", async () => {
    const bytes = readExample("cube-scene.usda");
    const parsed = parseUsdBytes(bytes, "cube-scene.usda");
    expect(parsed.kind).toBe("usda");
    expect(parsed.upAxis).toBe("y");
    expect(parsed.metersPerUnit).toBe(1);

    const group = await composeUsdScene(parsed, { decodeTextures: false });
    let meshCount = 0;
    let vertexCount = 0;
    group.traverse((obj) => {
      if (obj instanceof Mesh) {
        meshCount += 1;
        const pos = obj.geometry.getAttribute("position");
        vertexCount += pos?.count ?? 0;
      }
    });
    expect(meshCount).toBe(1);
    expect(vertexCount).toBeGreaterThanOrEqual(8);
  });

  it("parses prism-scene.usdz including embedded PNG texture dimensions", async () => {
    const bytes = readExample("prism-scene.usdz");
    const parsed = parseUsdBytes(bytes, "prism-scene.usdz", { includeTextures: true });
    expect(parsed.kind).toBe("usdz");
    expect(parsed.rootLayerPath).toBe("prism.usda");
    expect(parsed.entryCount).toBe(2);
    expect(parsed.textures).toHaveLength(1);
    expect(parsed.textures[0]).toMatchObject({
      path: "textures/checker.png",
      mimeType: "image/png",
      width: 16,
      height: 16,
    });
  });

  it("decodes color-cloud.splat with accurate count, rebased positions, and covariance", () => {
    const bytes = readExample("color-cloud.splat");
    const cloud = parseSplatBytes(bytes);
    expect(cloud.kind).toBe("splat");
    expect(cloud.totalCount).toBe(256);
    expect(cloud.count).toBe(256);
    expect(cloud.positions.length).toBe(256 * 3);
    expect(cloud.covA.length).toBe(256 * 3);
    expect(cloud.covB.length).toBe(256 * 3);
    expect(cloud.colors.length).toBe(256 * 4);
    expect(cloud.covA[0]).toBeGreaterThan(0);
    expect(cloud.worldMax[0] - cloud.worldMin[0]).toBeGreaterThan(2.5);
  });

  it("decodes color-cloud.spz (v2) and synthetic SPZ v3 smallest-three quaternion", async () => {
    const bytes = readExample("color-cloud.spz");
    const cloud = await parseSpzBlob(bytes, new AbortController().signal);
    expect(cloud.kind).toBe("spz");
    expect(cloud.version).toBe(2);
    expect(cloud.totalCount).toBe(128);
    expect(cloud.count).toBe(128);
    expect(cloud.antialiased).toBe(true);
    expect(cloud.shDegree).toBe(0);

    // Synthetic SPZ v3 with 1 splat and identity quaternion (largest = w = index 3, others = 0)
    const rawV3 = new Uint8Array(16 + 9 + 1 + 3 + 3 + 4);
    const dv = new DataView(rawV3.buffer);
    dv.setUint32(0, 0x5053474e, true);
    dv.setUint32(4, 3, true); // version 3
    dv.setUint32(8, 1, true); // 1 point
    rawV3[12] = 0;
    rawV3[13] = 12;
    rawV3[16 + 9] = 255; // alpha
    rawV3[16 + 9 + 1 + 3] = 160; // scale x = exp(0) = 1
    rawV3[16 + 9 + 1 + 4] = 160;
    rawV3[16 + 9 + 1 + 5] = 160;
    dv.setUint32(16 + 9 + 1 + 3 + 3, 3 << 30, true); // largest = w (index 3)

    const v3Cloud = parseSpzPayload(rawV3);
    expect(v3Cloud.version).toBe(3);
    expect(v3Cloud.count).toBe(1);
    expect(v3Cloud.covA[0]).toBeCloseTo(1, 3);
    expect(v3Cloud.covB[0]).toBeCloseTo(1, 3);
    expect(v3Cloud.covB[2]).toBeCloseTo(1, 3);
  });

  it("throws ViewerError on corrupt inputs and oversized budgets", () => {
    expect(() => parseUsdBytes(new Uint8Array(0), "empty.usda")).toThrow(ViewerError);
    expect(() => parseSplatBytes(new Uint8Array(15))).toThrow(ViewerError);
    expect(() => parseSpzPayload(new Uint8Array(8))).toThrow(ViewerError);
    expect(SCENE_3D_LIMITS.maxInputBytes).toBe(256 * 1024 * 1024);
  });
});
