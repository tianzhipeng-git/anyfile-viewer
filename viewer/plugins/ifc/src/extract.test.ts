// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError, DEFAULT_READ_MAX_BYTES, type VendorAssets } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import extractor from "./extract";

const EXAMPLES = resolve(process.cwd(), "examples");
const FIXTURES = resolve(process.cwd(), "fixtures");
const NOOP_VENDOR: VendorAssets = { url: async () => "", bytes: async () => new Uint8Array() };

function createFixtureContext(dir: string, filename: string) {
  const filePath = resolve(dir, filename);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, filename, filePath),
    file: new File([bytes], filename),
    vendor: NOOP_VENDOR,
    signal: new AbortController().signal,
  };
}

function createRoomContext() {
  return createFixtureContext(EXAMPLES, "room.ifc");
}

describe("ifc ./extract compliance", () => {
  it("passes extractor compliance on room.ifc example", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "room.ifc",
        filePath: resolve(EXAMPLES, "room.ifc"),
        invalidBytes: new TextEncoder().encode("not an ifc file"),
        filter: "wall",
        smallMaxBytes: 180,
      },
    ]);
  });

  it("extracts STEP header fields, entity counts, and named elements", async () => {
    const context = createRoomContext();
    const inspected = await extractor.inspect(context);

    expect(inspected.metadata).toMatchObject({
      schema: "IFC4",
      fileName: "room.ifc",
      projectName: "Room fixture",
      originatingSystem: "Anyfile",
      totalEntities: 53,
      namedElementCount: 6,
    });

    const header = await extractor.read(context, { target: "header", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(header.contentType).toBe("json");
    expect(JSON.parse(header.content)).toMatchObject({
      schemas: ["IFC4"],
      name: "room.ifc",
      implementationLevel: "2;1",
    });

    const entities = await extractor.read(context, { target: "entities", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(entities.content).toContain("IFCBUILDINGELEMENTPROXY");

    const elements = await extractor.read(context, { target: "elements", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(elements.content).toContain("North wall");
    expect(elements.content).toContain("Floor");

    const proxies = await extractor.read(context, {
      target: "type:IFCBUILDINGELEMENTPROXY",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(proxies.contentType).toBe("text");
    expect(proxies.content).toContain("#26=IFCBUILDINGELEMENTPROXY");

    await expect(
      extractor.read(context, { target: "type:NO_SUCH_ENTITY", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });

  it("handles chunk boundaries, block comments, escaped quotes, and semicolons in strings", async () => {
    const stepText = [
      "ISO-10303-21;",
      "HEADER;",
      "/* leading /* comment with 'quotes' and ; semicolons */",
      "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
      "FILE_NAME('chunk''test;file','2026-12-01T00:00:00',('Alice'),('Org'),'Pre','Sys','Auth');",
      "FILE_SCHEMA(('IFC4'));",
      "ENDSEC;",
      "DATA;",
      "#1=/* inline */IFCPROJECT('0123456789012345678901',$,'Proj; ''Main''',$,$,$,$,$,$);",
      "#2=IFCWALL('ABCDEFGHIJKLMNOPQRSTUV',$,'Wall; \\X2\\00E4\\X0\\ ''North''',$,$,$,$,$);",
      `#3=IFCCARTESIANPOINTLIST3D((${"(0.,0.,0.),".repeat(8_000)}(1.,1.,1.)));`,
      "ENDSEC;",
      "END-ISO-10303-21;",
    ].join("\n");
    const raw = new TextEncoder().encode(stepText);
    const baseSource = createBufferBinarySource(raw, "chunked.ifc");
    let maxReadRequest = 0;

    // Force tiny 19-byte reads so /*, */, '', UTF-8, header, and statements all split across chunks.
    const context = {
      source: {
        ...baseSource,
        async read(offset: number, length: number, signal?: AbortSignal) {
          maxReadRequest = Math.max(maxReadRequest, length);
          return baseSource.read(offset, Math.min(length, 19), signal);
        },
      },
      file: new File([], "chunked.ifc"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const inspected = await extractor.inspect(context);
    expect(maxReadRequest).toBeLessThanOrEqual(512 * 1024);
    expect(inspected.metadata).toMatchObject({
      schema: "IFC4",
      fileName: "chunk'test;file",
      projectName: "Proj; 'Main'",
      totalEntities: 3,
      uniqueEntityTypes: 3,
      namedElementCount: 2,
    });

    const elements = await extractor.read(context, { target: "elements", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(elements.content).toContain("Wall; ä 'North'");
    expect(elements.content).toContain("Proj; 'Main'");
  });

  it("streams large IFC files in bounded chunks and stops early for header-only reads", async () => {
    const encoder = new TextEncoder();
    const headerPart = encoder.encode(
      [
        "ISO-10303-21;",
        "HEADER;",
        "FILE_DESCRIPTION(('Large'),'2;1');",
        "FILE_NAME('large.ifc','2026-12-01T00:00:00',(''),(''),'','','');",
        "FILE_SCHEMA(('IFC2X3'));",
        "ENDSEC;",
        "DATA;",
        "#1=IFCPROJECT('1234567890123456789012',$,'Big Model',$,$,$,$,$,$);\n",
      ].join("\n"),
    );
    const repeatedLine = encoder.encode("#99=IFCCARTESIANPOINT((0.,0.,0.));\n");
    const repeatCount = 100_000; // ~3.5 MiB generated on demand without full-file allocation
    const footerPart = encoder.encode("ENDSEC;\nEND-ISO-10303-21;\n");
    const totalSize = headerPart.byteLength + repeatedLine.byteLength * repeatCount + footerPart.byteLength;
    const dataEnd = headerPart.byteLength + repeatedLine.byteLength * repeatCount;

    let bytesRead = 0;
    let maxReadChunk = 0;
    const virtualSource = {
      name: "large.ifc",
      size: totalSize,
      async read(offset: number, length: number) {
        maxReadChunk = Math.max(maxReadChunk, length);
        const start = Math.max(0, Math.min(offset, totalSize));
        const count = Math.max(0, Math.min(length, totalSize - start));
        const out = new Uint8Array(count);
        for (let i = 0; i < count; i += 1) {
          const pos = start + i;
          if (pos < headerPart.byteLength) {
            out[i] = headerPart[pos]!;
          } else if (pos < dataEnd) {
            out[i] = repeatedLine[(pos - headerPart.byteLength) % repeatedLine.byteLength]!;
          } else {
            out[i] = footerPart[pos - dataEnd]!;
          }
        }
        bytesRead += count;
        return out;
      },
      readSync() {
        return 0;
      },
    };

    const context = {
      source: virtualSource,
      file: new File([], "large.ifc"),
      vendor: NOOP_VENDOR,
      signal: new AbortController().signal,
    };

    const headerRes = await extractor.read(context, { target: "header", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(JSON.parse(headerRes.content)).toMatchObject({ name: "large.ifc", schemas: ["IFC2X3"] });
    // Header read should stop after the first 512 KiB chunk rather than scanning the full 3.5 MiB file.
    expect(bytesRead).toBeLessThan(totalSize);

    bytesRead = 0;
    const inspected = await extractor.inspect(context);
    expect(maxReadChunk).toBeLessThanOrEqual(512 * 1024);
    expect(inspected.metadata).toMatchObject({
      schema: "IFC2X3",
      projectName: "Big Model",
      totalEntities: repeatCount + 1,
      uniqueEntityTypes: 2,
      namedElementCount: 1,
    });
  });

  it("extracts spatial hierarchy, property sets, quantities, and element details on bim-building.ifc", async () => {
    await assertExtractorCompliance(extractor, [
      {
        name: "bim-building.ifc",
        filePath: resolve(FIXTURES, "bim-building.ifc"),
        invalidBytes: new TextEncoder().encode("not an ifc file"),
        filter: "FireRating",
        smallMaxBytes: 220,
      },
    ]);

    const context = createFixtureContext(FIXTURES, "bim-building.ifc");
    const inspected = await extractor.inspect(context);

    expect(inspected.metadata).toMatchObject({
      schema: "IFC4",
      projectName: "Campus Pavilion",
      spatialNodeCount: 6,
      storeyCount: 2,
      propertySetCount: 4,
    });
    expect(inspected.targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["hierarchy", "properties", "pset:Pset_WallCommon", "pset:Qto_WallBaseQuantities"]),
    );

    const hierarchy = await extractor.read(context, { target: "hierarchy", maxBytes: DEFAULT_READ_MAX_BYTES });
    expect(hierarchy.content).toContain("Campus Pavilion");
    expect(hierarchy.content).toContain("North Campus");
    expect(hierarchy.content).toContain("Pavilion A");
    expect(hierarchy.content).toContain("Level 1");
    expect(hierarchy.content).toContain("Level 2");
    expect(hierarchy.content).toContain("[elevation: 3200]");
    expect(hierarchy.content).toContain("North Wall 北墙");

    const properties = await extractor.read(context, {
      target: "properties",
      filter: "FireRating",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(properties.filterApplied).toBe(true);
    expect(properties.content).toContain("Pset_WallCommon");
    expect(properties.content).toContain("2HR");

    const pset = await extractor.read(context, {
      target: "pset:Pset_WallCommon",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(pset.content).toContain("ThermalTransmittance");
    expect(pset.content).toContain("0.24");
    expect(pset.content).toContain("North Wall 北墙");

    const element = await extractor.read(context, {
      target: "element:#36",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(element.content).toContain("Campus Pavilion / North Campus / Pavilion A / Level 1");
    expect(element.content).toContain("Pset_WallCommon");
    expect(element.content).toContain("Qto_WallBaseQuantities");
    expect(element.content).toContain("Pset_ConcreteElementGeneral");
    expect(element.content).toContain("C30/37");

    await expect(
      extractor.read(context, { target: "pset:NoSuchPset", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
    await expect(
      extractor.read(context, { target: "element:999999", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });
});
