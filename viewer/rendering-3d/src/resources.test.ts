import { describe, it, expect, vi } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from "three";
import { disposeObject, inspectObject } from "./resources";
describe("3D document ownership and bounds", () => {
  it("fits a point, tiny geometry and shared resources", () => {
    const root = new Group(); const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0], 3));
    const material = new MeshBasicMaterial(); root.add(new Mesh(geometry, material), new Mesh(geometry, material));
    expect(inspectObject(root).vertices).toBe(3);
    expect(inspectObject(root).size.x).toBeCloseTo(0.01);
    const geometryDispose = vi.spyOn(geometry, "dispose"), materialDispose = vi.spyOn(material, "dispose");
    disposeObject(root); disposeObject(root); expect(geometryDispose).toHaveBeenCalledTimes(1); expect(materialDispose).toHaveBeenCalledTimes(1);
  });
  it("counts instanced mesh triangles, keeps 1 draw call, and disposes instance buffers", () => {
    const root = new Group();
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const material = new MeshBasicMaterial();
    const instanced = new InstancedMesh(geometry, material, 3);
    instanced.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0));
    instanced.setMatrixAt(1, new Matrix4().makeTranslation(5, 0, 0));
    instanced.setMatrixAt(2, new Matrix4().makeTranslation(10, 0, 0));
    instanced.computeBoundingBox();
    root.add(instanced);
    const stats = inspectObject(root);
    expect(stats.draws).toBe(1);
    expect(stats.triangles).toBe(3);
    expect(stats.size.x).toBeCloseTo(11);
    const instancedDispose = vi.spyOn(instanced, "dispose");
    disposeObject(root);
    expect(instancedDispose).toHaveBeenCalledTimes(1);
  });
  it("skips empty placeholder meshes while still rejecting empty scenes", () => {
    const root = new Group();
    const empty = new BufferGeometry();
    const valid = new BufferGeometry();
    valid.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    root.add(new Mesh(empty), new Mesh(valid));
    const stats = inspectObject(root);
    expect(stats.vertices).toBe(3);
    expect(stats.draws).toBe(1);
    expect(() => inspectObject(new Mesh(new BufferGeometry()))).toThrow("Empty scene");
    disposeObject(root);
  });
  it("rejects bad indices and nonfinite positions", () => {
    const geometry = new BufferGeometry(); geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0], 3)); geometry.setIndex([2]);
    expect(() => inspectObject(new Mesh(geometry))).toThrow("Invalid index");
    geometry.setIndex(null); geometry.setAttribute("position", new Float32BufferAttribute([NaN, 0, 0], 3));
    expect(() => inspectObject(new Mesh(geometry))).toThrow("Non-finite");
  });
});
