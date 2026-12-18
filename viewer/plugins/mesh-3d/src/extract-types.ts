import type { JsonValue } from "@anyfile/viewer-protocol";

export type Mesh3dFormat = "stl" | "obj" | "ply" | "off" | "gltf" | "glb" | "fbx" | "dae" | "skp";

export interface Bounds3D {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface MeshRecord {
  name: string;
  kind: "mesh" | "line" | "points";
  vertices: number;
  triangles: number;
  material?: string;
}

export interface NodeRecord {
  depth: number;
  name: string;
  type: string;
  vertices: number;
  triangles: number;
  material?: string;
  layer?: string;
}

export interface MaterialRecord {
  name: string;
  type: string;
  color?: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  textures?: string[];
}

export interface AnimationRecord {
  name: string;
  duration: number;
  tracks: number;
}

export interface LayerRecord {
  name: string;
  visible: boolean;
  color?: string;
  nodeCount: number;
}

export interface Mesh3dAnalysis {
  format: Mesh3dFormat;
  sizeBytes: number;
  meshCount: number;
  totalVertices: number;
  totalTriangles: number;
  totalLines?: number;
  totalPoints?: number;
  nodeCount: number;
  materialCount: number;
  animationCount: number;
  layerCount: number;
  bounds: Bounds3D | null;
  meshes: MeshRecord[];
  nodes: NodeRecord[];
  materials: MaterialRecord[];
  animations: AnimationRecord[];
  layers: LayerRecord[];
  extra: Record<string, JsonValue>;
}

export const MAX_EXTRACT_RECORDS = 4096;

export function makeBounds(min: [number, number, number], max: [number, number, number]): Bounds3D | null {
  if (![...min, ...max].every(Number.isFinite)) return null;
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

export function boundsFromPositions(arrays: Float32Array[], origin: readonly number[] = [0, 0, 0]): Bounds3D | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let hasAny = false;
  for (const positions of arrays) {
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i] + origin[0];
      const y = positions[i + 1] + origin[1];
      const z = positions[i + 2] + origin[2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      hasAny = true;
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
  }
  return hasAny ? makeBounds(min, max) : null;
}

export function rgbFloatToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export function rgbByteToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
