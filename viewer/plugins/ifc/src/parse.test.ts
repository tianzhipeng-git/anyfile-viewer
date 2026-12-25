// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { IfcAPI } from "web-ifc";
import { Box3, Vector3 } from "three";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import { parseIfc } from "./parse";
import { ifcDocument } from "./adapter";
import { isIfcHeader } from "./probe";
const bytes = readFileSync(new URL("../fixtures/room.ifc", import.meta.url));
const bimBytes = readFileSync(new URL("../fixtures/bim-building.ifc", import.meta.url));
describe("IFC geometry", () => {
  it("parses real IFC with meter scaling, Y-up, placements, names and colors", async () => {
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    try {
      const data = parseIfc(api, bytes);
      expect(data.schema).toBe("IFC4"); expect(data.elements).toHaveLength(5);
      expect(data.elements.map(item => item.name)).toContain("North wall");
      expect(data.elements[0].parts[0].color).toEqual(expect.arrayContaining([0.65, 0.75, 0.85]));
      const doc = ifcDocument(data);
      try {
        expect(doc.units).toBe("m"); expect(doc.up).toBe("y");
        const size = new Box3().setFromObject(doc.root).getSize(new Vector3());
        expect(size.x).toBeCloseTo(6); expect(size.y).toBeCloseTo(3.2); expect(size.z).toBeCloseTo(4);
        expect(inspectObject(doc.root).triangles).toBeGreaterThan(0);
      } finally { disposeObject(doc.root); }
    } finally { api.Dispose(); }
  });
  it("keeps visible solids when the parser also returns empty mesh representations", async () => {
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    const getGeometry = api.GetGeometry.bind(api);
    vi.spyOn(api, "GetGeometry").mockImplementation((model, id) => {
      const geometry = getGeometry(model, id);
      if (id === 23) {
        geometry.GetVertexDataSize = () => 0;
        geometry.GetIndexDataSize = () => 0;
      }
      return geometry;
    });
    try {
      const data = parseIfc(api, bytes);
      expect(data.elements).toHaveLength(4);
      expect(data.elements.map(item => item.name)).toContain("North wall");
      expect(data.geometries.every(item => item.vertices.length > 0)).toBe(true);
    } finally { api.Dispose(); }
  });
  it.each(["IFC2X3", "IFC4X3_ADD2"])("reads the supported %s schema", async (schema) => {
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    try {
      let source = bytes.toString().replace("'IFC4'", `'${schema}'`);
      if (schema === "IFC2X3") source = source.replaceAll(",$,.NOTDEFINED.);", ",$,.ELEMENT.);");
      expect(parseIfc(api, new TextEncoder().encode(source)).elements).toHaveLength(5);
    } finally { api.Dispose(); }
  });
  it("rejects excessive decoded geometry before copying and closes the model", async () => {
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    const original = api.GetGeometry.bind(api);
    const close = vi.spyOn(api, "CloseModel");
    const copy = vi.spyOn(api, "GetVertexArray");
    vi.spyOn(api, "GetGeometry").mockImplementation((model, id) => {
      const geometry = original(model, id);
      geometry.GetVertexDataSize = () => 6_000_001 * 6;
      return geometry;
    });
    try {
      expect(() => parseIfc(api, bytes)).toThrow(RangeError);
      expect(copy).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
    } finally { api.Dispose(); }
  });
  it("rejects non-IFC STEP, unsupported schemas and empty models", async () => {
    expect(isIfcHeader("ISO-10303-21; FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));" )).toBe(false);
    expect(isIfcHeader("ISO-10303-21; FILE_SCHEMA(('IFC2X2'));" )).toBe(false);
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    try {
      expect(() => parseIfc(api, new TextEncoder().encode("bad"))).toThrow("header");
      const empty = new TextEncoder().encode("ISO-10303-21; HEADER; FILE_SCHEMA(('IFC4')); ENDSEC; DATA; ENDSEC; END-ISO-10303-21;");
      expect(() => parseIfc(api, empty)).toThrow("No visible IFC geometry");
    } finally { api.Dispose(); }
  });
  it("extracts BIM spatial hierarchy, property sets, quantities, and type-inherited properties", async () => {
    const api = new IfcAPI(); await api.Init(); api.SetLogLevel(6);
    try {
      const data = parseIfc(api, bimBytes);
      expect(data.elements).toHaveLength(3);
      expect(data.bim).toBeDefined();
      const bim = data.bim!;
      expect(bim.spatialNodeCount).toBe(6);
      expect(bim.storeyCount).toBe(2);
      expect(bim.propertySetCount).toBe(4);
      expect(bim.spatialRoots).toHaveLength(1);
      const project = bim.spatialRoots[0]!;
      expect(project.name).toBe("Campus Pavilion");
      const building = project.children[0]!.children[0]!;
      expect(building.name).toBe("Pavilion A");
      expect(building.children.map((s) => ({ name: s.name, elevation: s.elevation }))).toEqual([
        { name: "Level 1", elevation: 0 },
        { name: "Level 2", elevation: 3200 },
      ]);
      const wall = bim.elements[36]!;
      expect(wall.name).toBe("North Wall 北墙");
      expect(wall.psetIds).toEqual(expect.arrayContaining([206, 222, 231]));
      expect(bim.propertySets[206]!.properties).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "IsExternal", value: "true" }),
          expect.objectContaining({ name: "FireRating", value: "2HR" }),
          expect.objectContaining({ name: "ThermalTransmittance", value: "0.24" }),
          expect.objectContaining({ name: "AcousticRating", value: "STC50, ClassA" }),
        ]),
      );
      expect(bim.propertySets[222]!.kind).toBe("quantity");
      expect(bim.propertySets[231]!.properties).toEqual([
        expect.objectContaining({ name: "StrengthClass", value: "C30/37" }),
      ]);
    } finally { api.Dispose(); }
  });
});
