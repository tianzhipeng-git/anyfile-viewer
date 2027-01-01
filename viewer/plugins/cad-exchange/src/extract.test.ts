// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeVendorAssets } from "@anyfile/runtime-assets/node";
import { AgentError, DEFAULT_READ_MAX_BYTES, type ExtractContext } from "@anyfile/viewer-protocol";
import { assertExtractorCompliance, createBufferBinarySource } from "@anyfile/viewer-test";

import cadExchangeExtractor from "./extract";
import { detectCadFormat, parseCadExchangeHeader } from "./header";

const EXAMPLES = resolve(__dirname, "../examples");

function makeContext(name: string): ExtractContext {
  const filePath = resolve(EXAMPLES, name);
  const bytes = new Uint8Array(readFileSync(filePath));
  return {
    source: createBufferBinarySource(bytes, name, filePath),
    file: new File([bytes], name),
    vendor: createNodeVendorAssets(),
    signal: new AbortController().signal,
  };
}

function makeIgesLine(content: string, section: string, seq: number): string {
  return content.slice(0, 72).padEnd(72, " ") + section + String(seq).padStart(7, " ");
}

describe("cad-exchange Agent extractor", () => {
  it("passes extractor compliance on pump-manifold.step", async () => {
    await assertExtractorCompliance(cadExchangeExtractor, [
      {
        name: "pump-manifold.step",
        filePath: resolve(EXAMPLES, "pump-manifold.step"),
        invalidBytes: new TextEncoder().encode("not a step cad file"),
        filter: "Pump",
        smallMaxBytes: 180,
      },
    ]);
  }, 30_000);

  it("extracts STEP metadata, header JSON, assembly tree, and meshes", async () => {
    const context = makeContext("pump-manifold.step");
    const inspected = await cadExchangeExtractor.inspect(context);

    expect(inspected.metadata.format).toBe("step");
    expect(inspected.metadata.schema).toBe("AUTOMOTIVE_DESIGN");
    expect(inspected.metadata.originatingSystem).toBe("SolidWorks 2020");
    expect(inspected.metadata.units).toBe("mm");
    expect(Number(inspected.metadata.meshCount)).toBeGreaterThanOrEqual(1);
    expect(Number(inspected.metadata.brepFaceCount)).toBeGreaterThan(0);
    expect(Number(inspected.metadata.totalVertices)).toBeGreaterThan(0);
    expect(Number(inspected.metadata.totalTriangles)).toBeGreaterThan(0);
    expect(inspected.metadata.bounds).toMatchObject({
      min: expect.any(Array),
      max: expect.any(Array),
      size: expect.any(Array),
    });

    const headerRes = await cadExchangeExtractor.read(context, {
      target: "header",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(headerRes.contentType).toBe("json");
    expect(JSON.parse(headerRes.content)).toMatchObject({
      format: "step",
      schemas: ["AUTOMOTIVE_DESIGN"],
      fileName: "Pump Manifold v2 (5-axis).STEP",
      originatingSystem: "SolidWorks 2020",
      preprocessorVersion: "SwSTEP 2.0",
    });

    const treeRes = await cadExchangeExtractor.read(context, {
      target: "tree",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(treeRes.content).toContain("Pump Manifold");

    const meshesRes = await cadExchangeExtractor.read(context, {
      target: "meshes",
      maxBytes: DEFAULT_READ_MAX_BYTES,
    });
    expect(meshesRes.content).toContain("| # | Name | Vertices | Triangles | B-Rep Faces |");

    await expect(
      cadExchangeExtractor.read(context, { target: "nonexistent", maxBytes: DEFAULT_READ_MAX_BYTES }),
    ).rejects.toMatchObject({ code: "target-not-found" } satisfies Partial<AgentError>);
  });

  it("parses IGES Start and Global headers", () => {
    const igesText = [
      makeIgesLine("Sample IGES bracket export", "S", 1),
      makeIgesLine("1H,,1H;,7HBRACKET,11Hbracket.igs,10HFreeCAD021,8HIGES-5.3,", "G", 1),
      makeIgesLine("32,38,6,308,15,7HBRACKET,1.0,2,2HMM,1,0.01,15H20260101.120000,", "G", 2),
      makeIgesLine("0.0001,100.0,5HAlice,9HAcme Corp,11,0;", "G", 3),
      makeIgesLine("     110       1       0       0       0       0       0       000000000", "D", 1),
    ].join("\n");
    const bytes = new TextEncoder().encode(igesText);

    expect(detectCadFormat(bytes, "bracket.igs")).toBe("iges");
    const header = parseCadExchangeHeader("iges", bytes);
    expect(header).toEqual({
      format: "iges",
      startComments: ["Sample IGES bracket export"],
      productIdSender: "BRACKET",
      fileName: "bracket.igs",
      nativeSystemId: "FreeCAD021",
      preprocessorVersion: "IGES-5.3",
      unitsFlag: 2,
      units: "MM",
      timeStamp: "20260101.120000",
      author: "Alice",
      organization: "Acme Corp",
    });
  });

  it("parses BREP header and topology section counts", () => {
    const brepText = [
      "DBRep_DrawableShape",
      "",
      "CASCADE Topology V1, (c) Matra-Datavision",
      "Locations 2",
      "Curve2ds 4",
      "Curves 3",
      "Surfaces 1",
      "TShapes 8",
    ].join("\n");
    const bytes = new TextEncoder().encode(brepText);

    expect(detectCadFormat(bytes, "part.brep")).toBe("brep");
    const header = parseCadExchangeHeader("brep", bytes);
    expect(header).toEqual({
      format: "brep",
      headerType: "DBRep_DrawableShape",
      version: "V1",
      sections: {
        Locations: 2,
        Curve2ds: 4,
        Curves: 3,
        Surfaces: 1,
        TShapes: 8,
      },
    });
  });
});
