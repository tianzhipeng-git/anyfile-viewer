// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";
import pointCloudExtractor, { parseLasHeaderDetails, parseLasVlrs } from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function makeContextFromFile(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function makeContextFromBytes(name: string, bytes: Uint8Array): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function buildSyntheticLas(options: {
  compressed?: boolean;
  vlrs?: { userId: string; recordId: number; description: string; payload: Uint8Array }[];
  pointCount?: number;
}): Uint8Array {
  const vlrs = options.vlrs ?? [];
  const vlrBytesTotal = vlrs.reduce((sum, v) => sum + 54 + v.payload.byteLength, 0);
  const headerSize = 227;
  const offsetToPointData = headerSize + vlrBytesTotal;
  const pointCount = options.pointCount ?? 2;
  const pointRecordLength = 20;
  const bodyBytes = options.compressed ? 16 : pointCount * pointRecordLength;
  const buf = new Uint8Array(offsetToPointData + bodyBytes);
  const view = new DataView(buf.buffer);
  const enc = new TextEncoder();

  buf.set(enc.encode("LASF"), 0);
  view.setUint16(4, 7, true);
  view.setUint8(24, 1);
  view.setUint8(25, 2);
  buf.set(enc.encode("TEST-SYS"), 26);
  buf.set(enc.encode("anyfile-test"), 58);
  view.setUint16(90, 120, true);
  view.setUint16(92, 2025, true);
  view.setUint16(94, headerSize, true);
  view.setUint32(96, offsetToPointData, true);
  view.setUint32(100, vlrs.length, true);
  view.setUint8(104, options.compressed ? 128 : 0);
  view.setUint16(105, pointRecordLength, true);
  view.setUint32(107, pointCount, true);
  view.setFloat64(131, 0.01, true);
  view.setFloat64(139, 0.01, true);
  view.setFloat64(147, 0.01, true);
  view.setFloat64(155, 0, true);
  view.setFloat64(163, 0, true);
  view.setFloat64(171, 0, true);
  // Max X, Min X, Max Y, Min Y, Max Z, Min Z
  view.setFloat64(179, 10, true);
  view.setFloat64(187, -5, true);
  view.setFloat64(195, 20, true);
  view.setFloat64(203, 0, true);
  view.setFloat64(211, 30, true);
  view.setFloat64(219, 1, true);

  let pos = headerSize;
  for (const vlr of vlrs) {
    buf.set(enc.encode(vlr.userId).subarray(0, 16), pos + 2);
    view.setUint16(pos + 18, vlr.recordId, true);
    view.setUint16(pos + 20, vlr.payload.byteLength, true);
    buf.set(enc.encode(vlr.description).subarray(0, 32), pos + 22);
    buf.set(vlr.payload, pos + 54);
    pos += 54 + vlr.payload.byteLength;
  }

  return buf;
}

describe("point-cloud Agent extractor", () => {
  it("passes extractor compliance on helix.las, helix.pcd, and helix.xyz", async () => {
    await assertExtractorCompliance(pointCloudExtractor, [
      {
        name: "helix.las",
        filePath: resolve(EXAMPLES, "helix.las"),
        invalidBytes: new TextEncoder().encode("not a las file"),
        filter: "LAS",
        smallMaxBytes: 180,
      },
      {
        name: "helix.pcd",
        filePath: resolve(EXAMPLES, "helix.pcd"),
        invalidBytes: new TextEncoder().encode("not a pcd file"),
        filter: "PCD",
        smallMaxBytes: 180,
      },
      {
        name: "helix-binary.pcd",
        filePath: resolve(EXAMPLES, "helix-binary.pcd"),
        invalidBytes: new TextEncoder().encode("not a pcd file"),
        filter: "binary",
        smallMaxBytes: 180,
      },
      {
        name: "helix-compressed.pcd",
        filePath: resolve(EXAMPLES, "helix-compressed.pcd"),
        invalidBytes: new TextEncoder().encode("not a pcd file"),
        filter: "binary_compressed",
        smallMaxBytes: 180,
      },
      {
        name: "helix.xyz",
        filePath: resolve(EXAMPLES, "helix.xyz"),
        invalidBytes: new TextEncoder().encode("a b c\n"),
        filter: "XYZ",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts concrete LAS metadata, fields, and sample coordinates", async () => {
    const ctx = makeContextFromFile("helix.las");
    const inspected = await pointCloudExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("las");
    expect(inspected.metadata.version).toBe("1.2");
    expect(inspected.metadata.compressed).toBe(false);
    expect(Number(inspected.metadata.pointCount)).toBeGreaterThan(0);
    expect(inspected.metadata.bounds).toBeDefined();
    expect(Array.isArray(inspected.metadata.fields)).toBe(true);

    const fields = await pointCloudExtractor.read(ctx, { target: "fields", maxBytes: 4096 });
    expect(fields.content).toContain("| X |");

    const sample = await pointCloudExtractor.read(ctx, { target: "sample", maxBytes: 8192 });
    expect(sample.content).toContain("# Sample Points");
    expect(sample.content).toContain("| 0 |");
  });

  it("extracts concrete PCD and XYZ metadata, fields, and samples", async () => {
    for (const file of ["helix.pcd", "helix.xyz"]) {
      const ctx = makeContextFromFile(file);
      const inspected = await pointCloudExtractor.inspect(ctx);
      expect(inspected.metadata.format).toBe(file.endsWith(".pcd") ? "pcd" : "xyz");
      expect(Number(inspected.metadata.pointCount)).toBeGreaterThan(0);
      expect(inspected.metadata.bounds).toBeDefined();

      const fields = await pointCloudExtractor.read(ctx, { target: "fields", maxBytes: 4096 });
      expect(fields.content).toContain("| x |");

      const sample = await pointCloudExtractor.read(ctx, { target: "sample", maxBytes: 8192 });
      expect(sample.content).toContain("# Sample Points");
    }
  });

  it("extracts binary and binary_compressed PCD metadata, attributes, and RGB/intensity samples", async () => {
    for (const [file, encoding] of [
      ["helix-binary.pcd", "binary"],
      ["helix-compressed.pcd", "binary_compressed"],
    ] as const) {
      const ctx = makeContextFromFile(file);
      const inspected = await pointCloudExtractor.inspect(ctx);
      expect(inspected.metadata.format).toBe("pcd");
      expect(inspected.metadata.dataFormat).toBe(encoding);
      expect(inspected.metadata.pointCount).toBe(2000);
      expect(inspected.metadata.hasColor).toBe(true);
      expect(inspected.metadata.hasIntensity).toBe(true);

      const summary = await pointCloudExtractor.read(ctx, { target: "summary", maxBytes: 4096 });
      expect(summary.content).toContain(`Data Encoding**: ${encoding}`);
      expect(summary.content).toContain("RGB, Intensity");

      const sample = await pointCloudExtractor.read(ctx, { target: "sample", maxBytes: 8192 });
      expect(sample.content).toContain("| R | G | B | Intensity |");
    }
  });

  it("parses LAS VLR headers and exposes the vlrs target", async () => {
    const lasWithVlr = buildSyntheticLas({
      vlrs: [
        { userId: "LASF_Projection", recordId: 34735, description: "GeoKeyDirectoryTag", payload: new Uint8Array(8) },
        { userId: "anyfile", recordId: 42, description: "Custom tag", payload: new Uint8Array(4) },
      ],
    });
    const vlrs = parseLasVlrs(lasWithVlr.subarray(227, 227 + 54 + 8 + 54 + 4), 2);
    expect(vlrs).toHaveLength(2);
    expect(vlrs[0]).toMatchObject({ userId: "LASF_Projection", recordId: 34735, recordLengthAfterHeader: 8, description: "GeoKeyDirectoryTag" });

    const ctx = makeContextFromBytes("synthetic.las", lasWithVlr);
    const inspected = await pointCloudExtractor.inspect(ctx);
    expect(inspected.metadata.vlrCount).toBe(2);
    expect(inspected.targets.map((t) => t.id)).toContain("vlrs");

    const vlrTable = await pointCloudExtractor.read(ctx, { target: "vlrs", maxBytes: 4096 });
    expect(vlrTable.content).toContain("LASF_Projection");
    expect(vlrTable.content).toContain("GeoKeyDirectoryTag");
  });

  it("parses LAZ header and VLRs in pure JS without WASM and reports runtime-unavailable on sample", async () => {
    const lazBytes = buildSyntheticLas({
      compressed: true,
      vlrs: [{ userId: "laszip encoded", recordId: 22204, description: "LASzip VLR", payload: new Uint8Array(12) }],
      pointCount: 500,
    });
    const header = parseLasHeaderDetails(lazBytes.subarray(0, 375), lazBytes.byteLength, true);
    expect(header.compressed).toBe(true);
    expect(header.version).toBe("1.2");
    expect(header.pointCount).toBe(500);
    expect(header.generatingSoftware).toBe("anyfile-test");
    expect(header.bounds?.min).toEqual([-5, 0, 1]);
    expect(header.bounds?.max).toEqual([10, 20, 30]);

    const ctx = makeContextFromBytes("synthetic.laz", lazBytes);
    const inspected = await pointCloudExtractor.inspect(ctx);
    expect(inspected.metadata.format).toBe("laz");
    expect(inspected.metadata.compressed).toBe(true);
    expect(inspected.metadata.pointCount).toBe(500);
    expect(inspected.targets.map((t) => t.id)).toContain("vlrs");

    const summary = await pointCloudExtractor.read(ctx, { target: "summary", maxBytes: 4096 });
    expect(summary.content).toContain("LAZ compressed");

    await expect(pointCloudExtractor.read(ctx, { target: "sample", maxBytes: 4096 })).rejects.toMatchObject({
      code: "runtime-unavailable",
    } satisfies Partial<AgentError>);
  });
});
