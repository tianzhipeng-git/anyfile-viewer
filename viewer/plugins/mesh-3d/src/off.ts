import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial } from "three";
import type { Rendering3dDocument } from "@anyfile/rendering-3d";
import { parseInMeshWorker } from "./mesh-client";
import type { ParsedOffResult } from "./off-parse";

export function buildOffDocument(parsed: ParsedOffResult): Rendering3dDocument {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(parsed.positions, 3));
  geometry.setIndex(new BufferAttribute(parsed.indices, 1));
  geometry.computeVertexNormals();
  const root = new Group();
  root.add(new Mesh(geometry, new MeshStandardMaterial({ color: 0x7b9eb5, side: DoubleSide })));
  return { root };
}

export async function loadOff(source: Blob | ArrayBuffer, signal: AbortSignal): Promise<Rendering3dDocument> {
  const parsed = await parseInMeshWorker<ParsedOffResult>("off", source, signal);
  signal.throwIfAborted();
  return buildOffDocument(parsed);
}
