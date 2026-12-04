import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { parseKritaMaindoc, parseOraStackXml, summarize } from "./model";
import { oraKritaManifest } from "./manifest";

function xmlFrom(name: string, entry: string) {
  const bytes = new Uint8Array(readFileSync(join(process.cwd(), "examples", name)));
  return new TextDecoder().decode(unzipSync(bytes)[entry]!);
}

describe("ora-krita manifest", () => {
  it("declares .ora and .kra with workspace-free access", () => {
    expect(oraKritaManifest.id).toBe("ora-krita");
    const extensions = oraKritaManifest.formats.flatMap((format) => format.extensions);
    expect(extensions).toEqual([".ora", ".kra"]);
    expect(oraKritaManifest.workspaceAccess).toBe("none");
  });
});

describe("parseKritaMaindoc", () => {
  it("reads canvas size and a nested layer tree from a real Krita document", () => {
    const tree = parseKritaMaindoc(xmlFrom("Comics-USTemplate.kra", "maindoc.xml"));
    expect(tree.format).toBe("kra");
    expect(tree.width).toBe(2008);
    expect(tree.height).toBe(3071);
    // Top level: one group "Page0" and one paint layer "Background".
    expect(tree.layers.map((layer) => layer.name)).toEqual(["Page0", "Background"]);
    const group = tree.layers[0]!;
    expect(group.kind).toBe("group");
    expect(group.children?.map((layer) => layer.name)).toEqual([
      "Mask clone - outline", "Ink", "Color", "Sketch", "Mask",
    ]);
    expect(group.children?.every((layer) => layer.visible)).toBe(true);
    const summary = summarize(tree);
    expect(summary.total).toBe(7);
    expect(summary.visible).toBe(7);
  });

  it("maps opacity byte and blend mode", () => {
    const xml = `<?xml version="1.0"?><DOC xmlns="http://www.calligra.org/DTD/krita"><IMAGE name="x" width="10" height="20"><layers>
      <layer name="Paint" visible="0" opacity="128" compositeop="multiply" nodetype="paintlayer"/>
    </layers></IMAGE></DOC>`;
    const tree = parseKritaMaindoc(xml);
    expect(tree.layers).toHaveLength(1);
    expect(tree.layers[0]).toMatchObject({ name: "Paint", visible: false, blendMode: "multiply", kind: "layer" });
    expect(tree.layers[0]!.opacity).toBeCloseTo(128 / 255, 5);
  });
});

describe("parseOraStackXml", () => {
  it("reads nested stacks, visibility and composite-op from a real OpenRaster file", () => {
    const tree = parseOraStackXml(xmlFrom("fill_outlines.ora", "stack.xml"));
    expect(tree.format).toBe("ora");
    expect(tree.width).toBe(3456);
    expect(tree.height).toBe(3008);
    // Root stack mixes nested groups with plain layers (EmptyLayer, background).
    expect(tree.layers.map((layer) => layer.kind)).toEqual(["group", "group", "group", "group", "layer", "layer"]);
    const outlines = tree.layers.find((layer) => layer.name === "ClosedOutlines")!;
    expect(outlines.visible).toBe(false); // visibility="hidden"
    expect(outlines.children?.map((layer) => layer.name)).toEqual([
      "SmallSimple", "SmallComplex", "LargeSimple", "LargeComplex", "Minimal",
    ]);
    expect(outlines.children?.[0]).toMatchObject({ blendMode: "svg:src-over", kind: "layer" });
  });

  it("parses a flat stack of layers", () => {
    const xml = xmlFrom("smallimage.ora", "stack.xml");
    const tree = parseOraStackXml(xml);
    expect(tree.width).toBe(128);
    expect(tree.layers).toHaveLength(3);
    expect(tree.layers[2]).toMatchObject({ name: "background", visible: true });
  });
});
