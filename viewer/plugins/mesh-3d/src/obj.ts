import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  type Material,
} from "three";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { disposeObject, type Rendering3dDocument } from "@anyfile/rendering-3d";
import { selectMessages, type OpenViewerContext } from "@anyfile/viewer-protocol";
import { parseInMeshWorker } from "./mesh-client";
import type { ParsedObjResult } from "./obj-parse";
import { localResources, resourcePath } from "./resources";

export async function loadObj(source: Blob | ArrayBuffer, context: OpenViewerContext): Promise<Rendering3dDocument> {
  const parsed = await parseInMeshWorker<ParsedObjResult>("obj", source, context.signal);
  context.signal.throwIfAborted();
  return buildObjDocument(parsed, context);
}

export async function buildObjDocument(
  parsed: ParsedObjResult,
  context: OpenViewerContext,
): Promise<Rendering3dDocument> {
  const resources = localResources(context);
  let missing = false;
  const root = new Group();
  try {
    let materialCreator: ReturnType<MTLLoader["parse"]> | undefined;
    if (parsed.mtllibs.length > 0) {
      let materials = "";
      for (const uri of parsed.mtllibs) {
        const path = resourcePath(uri);
        const file = await context.workspace?.open(path, { signal: context.signal });
        if (!file) { missing = true; continue; }
        if (file.size > 1024 * 1024) throw new RangeError("MTL size budget");
        const text = await file.text();
        const directory = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
        const lines: string[] = [];
        for (const line of text.split(/\r?\n/)) {
          // Texture options require a real MTL grammar; unsupported maps are
          // omitted with a visible limitation, never handed to a network loader.
          if (/^\s*(?:map_\S+|bump|disp|decal|norm)\s/i.test(line)) {
            const match = /^\s*(map_Kd)\s+([^\s-][^\r\n]*)$/i.exec(line);
            if (!match) { missing = true; continue; }
            try {
              const url = await resources.prepare(directory + match[2].trim(), true);
              lines.push(`${match[1]} ${url}`);
            } catch (error) {
              if (context.signal.aborted) throw error;
              missing = true;
            }
          } else {
            lines.push(line);
          }
        }
        materials += lines.join("\n") + "\n";
      }
      if (materials) {
        materialCreator = new MTLLoader(resources.manager).parse(materials, "");
        materialCreator.preload();
      }
    }

    const materialCache = new Map<string, Material>();
    const resolveMeshMaterial = (name: string, hasColors: boolean): Material => {
      const key = `${name}\0${hasColors ? "1" : "0"}`;
      const cached = materialCache.get(key);
      if (cached) return cached;
      let mat: Material | undefined = name && materialCreator ? materialCreator.materials[name] : undefined;
      if (!mat) {
        mat = new MeshStandardMaterial({ color: 0x9bb1bd, vertexColors: hasColors, side: DoubleSide });
      } else if (hasColors) {
        mat = mat.clone();
        mat.vertexColors = true;
      }
      materialCache.set(key, mat);
      return mat;
    };

    for (const prim of parsed.primitives) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(prim.positions, 3));
      if (prim.normals) geometry.setAttribute("normal", new BufferAttribute(prim.normals, 3));
      if (prim.uvs) geometry.setAttribute("uv", new BufferAttribute(prim.uvs, 2));
      if (prim.colors) geometry.setAttribute("color", new BufferAttribute(prim.colors, 3));

      if (prim.kind === "mesh") {
        if (!prim.normals) geometry.computeVertexNormals();
        const mesh = new Mesh(geometry, resolveMeshMaterial(prim.materialName, Boolean(prim.colors)));
        if (prim.name) mesh.name = prim.name;
        root.add(mesh);
      } else if (prim.kind === "line") {
        const line = new LineSegments(geometry, new LineBasicMaterial({ color: 0x7b9eb5, vertexColors: Boolean(prim.colors) }));
        if (prim.name) line.name = prim.name;
        root.add(line);
      } else {
        const pts = new Points(geometry, new PointsMaterial({ color: 0x7b9eb5, vertexColors: Boolean(prim.colors), size: 2, sizeAttenuation: false }));
        if (prim.name) pts.name = prim.name;
        root.add(pts);
      }
    }

    // Image loading is asynchronous; wait before revoking local URLs.
    await resources.wait();
    return {
      root,
      description: missing
        ? selectMessages(context.locale, { en: "Some materials or textures are unavailable", "zh-CN": "部分材质或纹理不可用" })
        : undefined,
    };
  } catch (error) {
    disposeObject(root);
    throw error;
  } finally {
    resources.dispose();
  }
}
