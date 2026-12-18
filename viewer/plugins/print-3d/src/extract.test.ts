// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type ExtractContext, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import print3dExtractor from "./extract";

const EXAMPLES = resolve(__dirname, "../examples");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function makeContextFromBytes(bytes: Uint8Array, name: string, filePath?: string): ExtractContext {
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes.slice()], name),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function makeExampleContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return makeContextFromBytes(bytes, name, filePath);
}

async function buildSynthetic3mf(modelXml: string): Promise<Uint8Array> {
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
    "</Relationships>";
  const writer = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false });
  await writer.add("_rels/.rels", new TextReader(rels));
  await writer.add("3D/3dmodel.model", new TextReader(modelXml));
  const blob = await writer.close();
  return new Uint8Array(await blob.arrayBuffer());
}

describe("print-3d Agent extractor", () => {
  it("passes extractor compliance on tetra.3mf and tetra.amf examples", async () => {
    await assertExtractorCompliance(print3dExtractor, [
      {
        name: "tetra.3mf",
        filePath: resolve(EXAMPLES, "tetra.3mf"),
        invalidBytes: new TextEncoder().encode("not a 3mf archive"),
        filter: "millimeter",
        smallMaxBytes: 180,
      },
      {
        name: "tetra.amf",
        filePath: resolve(EXAMPLES, "tetra.amf"),
        invalidBytes: new TextEncoder().encode("not an amf xml file"),
        filter: "millimeter",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts concrete geometry, bounds, objects, and build items from tetra.3mf", async () => {
    const context = makeExampleContext("tetra.3mf");
    const inspected = await print3dExtractor.inspect(context);

    expect(inspected.metadata).toMatchObject({
      format: "3mf",
      unit: "millimeter",
      up: "z",
      objectCount: 1,
      buildItemCount: 1,
      totalVertices: 4,
      totalTriangles: 4,
      bounds: {
        min: [0, 0, 0],
        max: [10, 10, 10],
        size: [10, 10, 10],
      },
    });
    expect(Number(inspected.metadata.zipEntryCount)).toBeGreaterThanOrEqual(2);
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "objects", "build"]);

    const objects = await print3dExtractor.read(context, { target: "objects", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(objects.content).toContain("| ID | Name | Type | Vertices | Triangles | Components |");
    expect(objects.content).toContain("| 4 | 4 | 0 |");

    const build = await print3dExtractor.read(context, { target: "build", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(build.content).toContain("| # | Object ID | Part Number | Transform |");

    await expect(
      print3dExtractor.read(context, { target: "unknown", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });

  it("extracts concrete geometry and bounds from tetra.amf", async () => {
    const context = makeExampleContext("tetra.amf");
    const inspected = await print3dExtractor.inspect(context);

    expect(inspected.metadata).toMatchObject({
      format: "amf",
      unit: "millimeter",
      up: "z",
      objectCount: 1,
      volumeCount: 1,
      totalVertices: 4,
      totalTriangles: 4,
      bounds: {
        min: [0, 0, 0],
        max: [10, 10, 10],
        size: [10, 10, 10],
      },
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "objects"]);

    const objects = await print3dExtractor.read(context, { target: "objects", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(objects.content).toContain("| 1 | — | 4 | 1 | 4 |");
  });

  it("extracts metadata, basematerials, and transformed build bounds from synthetic 3MF", async () => {
    const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">Bracket Assembly</metadata>
  <metadata name="Designer">Ada Lovelace</metadata>
  <resources>
    <basematerials id="5">
      <base name="PLA Red" displaycolor="#CC2222"/>
      <base name="PETG Blue" displaycolor="#2244CC"/>
    </basematerials>
    <object id="1" name="Wedge" type="model" pid="5" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="2" y="0" z="0"/>
          <vertex x="0" y="3" z="0"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="1" partnumber="PN-100" transform="1 0 0 0 1 0 0 0 1 5 10 0"/>
  </build>
</model>`;
    const bytes = await buildSynthetic3mf(modelXml);
    const context = makeContextFromBytes(bytes, "bracket.3mf");

    const inspected = await print3dExtractor.inspect(context);
    expect(inspected.metadata).toMatchObject({
      format: "3mf",
      unit: "inch",
      objectCount: 1,
      buildItemCount: 1,
      materialCount: 2,
      metadataEntries: 2,
      totalVertices: 3,
      totalTriangles: 1,
      bounds: {
        min: [5, 10, 0],
        max: [7, 13, 0],
        size: [2, 3, 0],
      },
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "objects", "build", "materials", "metadata"]);

    const materials = await print3dExtractor.read(context, { target: "materials", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(materials.content).toContain("PLA Red");
    expect(materials.content).toContain("#CC2222");

    const metadata = await print3dExtractor.read(context, { target: "metadata", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(metadata.content).toContain("Bracket Assembly");
    expect(metadata.content).toContain("Ada Lovelace");

    const build = await print3dExtractor.read(context, { target: "build", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(build.content).toContain("PN-100");
  });

  it("extracts metadata and materials from synthetic AMF", async () => {
    const amfXml = `<amf unit="meter">
  <metadata type="name">Housing Shell</metadata>
  <metadata type="author">Grace Hopper</metadata>
  <material id="1">
    <metadata type="name">Nylon PA12</metadata>
    <color><r>0.2</r><g>0.4</g><b>0.8</b></color>
  </material>
  <object id="7">
    <metadata type="name">Shell Body</metadata>
    <mesh>
      <vertices>
        <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
        <vertex><coordinates><x>4</x><y>0</y><z>0</z></coordinates></vertex>
        <vertex><coordinates><x>0</x><y>5</y><z>6</z></coordinates></vertex>
      </vertices>
      <volume materialid="1">
        <triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle>
      </volume>
    </mesh>
  </object>
</amf>`;
    const bytes = new TextEncoder().encode(amfXml);
    const context = makeContextFromBytes(bytes, "housing.amf");

    const inspected = await print3dExtractor.inspect(context);
    expect(inspected.metadata).toMatchObject({
      format: "amf",
      unit: "meter",
      objectCount: 1,
      volumeCount: 1,
      materialCount: 1,
      metadataEntries: 2,
      totalVertices: 3,
      totalTriangles: 1,
      bounds: {
        min: [0, 0, 0],
        max: [4, 5, 6],
        size: [4, 5, 6],
      },
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(["summary", "objects", "materials", "metadata"]);

    const materials = await print3dExtractor.read(context, { target: "materials", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(materials.content).toContain("Nylon PA12");

    const metadata = await print3dExtractor.read(context, { target: "metadata", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(metadata.content).toContain("Housing Shell");
    expect(metadata.content).toContain("Grace Hopper");

    const objects = await print3dExtractor.read(context, { target: "objects", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(objects.content).toContain("Shell Body");
  });
});
