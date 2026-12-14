import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, Points, PointsMaterial } from "three";
import type { Rendering3dDocument } from "@anyfile/rendering-3d";
import { parseInMeshWorker } from "./mesh-client";
import type { ParsedPlyResult } from "./ply-parse";

export function buildPlyDocument(parsed: ParsedPlyResult): Rendering3dDocument {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(parsed.positions, 3));
  if (parsed.normals) geometry.setAttribute("normal", new BufferAttribute(parsed.normals, 3));
  if (parsed.colors) geometry.setAttribute("color", new BufferAttribute(parsed.colors, 3));
  if (parsed.uvs) geometry.setAttribute("uv", new BufferAttribute(parsed.uvs, 2));
  if (parsed.indices) geometry.setIndex(new BufferAttribute(parsed.indices, 1));

  const root = new Group();
  if (parsed.indices && parsed.indices.length > 0) {
    if (!parsed.normals) geometry.computeVertexNormals();
    root.add(new Mesh(geometry, new MeshStandardMaterial({ color: 0x9bb1bd, vertexColors: Boolean(parsed.colors), side: DoubleSide })));
  } else {
    root.add(new Points(geometry, new PointsMaterial({ color: 0x7b9eb5, vertexColors: Boolean(parsed.colors), size: 2, sizeAttenuation: false })));
  }
  return { root };
}

export async function loadPly(source: Blob | ArrayBuffer, signal: AbortSignal): Promise<Rendering3dDocument> {
  const parsed = await parseInMeshWorker<ParsedPlyResult>("ply", source, signal);
  signal.throwIfAborted();
  return buildPlyDocument(parsed);
}
