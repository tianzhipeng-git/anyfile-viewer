import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type Object3D,
} from "three";
import { disposeObject, type Rendering3dDocument } from "@anyfile/rendering-3d";
import { ViewerError, selectMessages, type Locale, type OpenViewerContext } from "@anyfile/viewer-protocol";
import { checkTexturePixelBudget, imagePixels } from "./image-budget";
import type { ParsedSkpScene, TransferableSkpMeshResource, TransferableSkpPrimitive } from "./skp";
import { skpLimitMessage, type SkpLimitDetail } from "./skp-limits";
import type { MeshWorkerErrorCode } from "./worker-error";

const SKP_TIMEOUT_MS = 120_000;

interface SkpWorkerMessage {
  type?: "progress" | "done" | "error";
  stage?: string;
  current?: number;
  total?: number;
  scene?: ParsedSkpScene;
  error?: MeshWorkerErrorCode;
  message?: string;
  detail?: SkpLimitDetail;
}

function progressMessage(locale: Locale, stage: string | undefined, current: number | undefined): string {
  const count = typeof current === "number" && current > 0 ? current.toLocaleString(locale) : undefined;
  if (stage === "build_scene") {
    return selectMessages(locale, {
      en: count ? `Building SketchUp scene (${count} instances)…` : "Building SketchUp scene…",
      "zh-CN": count ? `正在构建 SketchUp 场景（${count} 个实例）…` : "正在构建 SketchUp 场景…",
    });
  }
  return selectMessages(locale, {
    en: count ? `Parsing SketchUp geometry (${count} records)…` : "Parsing SketchUp geometry…",
    "zh-CN": count ? `正在解析 SketchUp 几何（${count} 条记录）…` : "正在解析 SketchUp 几何…",
  });
}

function createPrimitiveGeometry(prim: TransferableSkpPrimitive): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(prim.positions, 3));
  if (prim.normals.length === prim.positions.length) {
    geometry.setAttribute("normal", new BufferAttribute(prim.normals, 3));
  }
  if (prim.uvs.length === (prim.positions.length / 3) * 2) {
    geometry.setAttribute("uv", new BufferAttribute(prim.uvs, 2));
  }
  geometry.setIndex(new BufferAttribute(prim.indices, 1));
  return geometry;
}

function addPlacementBucket(
  target: Object3D,
  name: string,
  geometries: BufferGeometry[],
  materials: MeshStandardMaterial[],
  primitives: TransferableSkpPrimitive[],
  matrices: Float32Array,
  mirrored: boolean,
) {
  const instanceCount = matrices.length / 16;
  if (instanceCount <= 0) return;

  const singleMatrix = instanceCount === 1 ? new Matrix4().fromArray(matrices, 0) : undefined;
  const tempMatrix = instanceCount > 1 ? new Matrix4() : undefined;

  for (let i = 0; i < primitives.length; i++) {
    const geometry = geometries[i];
    const material = materials[primitives[i].materialIndex] ?? materials[0];
    if (instanceCount === 1 && singleMatrix) {
      const mesh = new Mesh(geometry, material);
      mesh.name = name;
      mesh.matrixAutoUpdate = false;
      if (mirrored) {
        mesh.matrix.makeScale(-1, 1, 1).multiply(singleMatrix);
      } else {
        mesh.matrix.copy(singleMatrix);
      }
      mesh.matrixWorldNeedsUpdate = true;
      target.add(mesh);
    } else if (tempMatrix) {
      const instanced = new InstancedMesh(geometry, material, instanceCount);
      instanced.name = name;
      if (mirrored) {
        // Flip mesh.matrixWorld determinant to < 0 so WebGL reverses triangle winding for mirrored instances.
        instanced.scale.set(-1, 1, 1);
      }
      for (let idx = 0; idx < instanceCount; idx++) {
        tempMatrix.fromArray(matrices, idx * 16);
        instanced.setMatrixAt(idx, tempMatrix);
      }
      instanced.instanceMatrix.needsUpdate = true;
      instanced.computeBoundingBox();
      instanced.computeBoundingSphere();
      target.add(instanced);
    }
  }
}

function addResource(
  root: Group,
  resource: TransferableSkpMeshResource,
  materials: MeshStandardMaterial[],
) {
  const geometries = resource.primitives.map(createPrimitiveGeometry);
  const needsGroup = resource.primitives.length > 1
    || (resource.matrices.length > 0 && Boolean(resource.mirroredMatrices?.length));
  const container: Object3D = needsGroup ? new Group() : root;
  if (needsGroup) {
    container.name = resource.name;
    root.add(container);
  }
  addPlacementBucket(container, resource.name, geometries, materials, resource.primitives, resource.matrices, false);
  if (resource.mirroredMatrices?.length) {
    addPlacementBucket(container, resource.name, geometries, materials, resource.primitives, resource.mirroredMatrices, true);
  }
}

export async function buildSkpDocument(
  scene: ParsedSkpScene,
  context: OpenViewerContext,
): Promise<Rendering3dDocument> {
  const root = new Group();
  root.name = "SKP";
  const createdMaterials: MeshStandardMaterial[] = [];
  const createdTextures: (Texture | null)[] = [];
  let missingImages = 0;

  try {
    let pixels = 0;
    for (const texEntry of scene.textures) {
      context.signal.throwIfAborted();
      const blob = new Blob([texEntry.data as BlobPart], { type: texEntry.mimeType });
      try {
        pixels += await imagePixels(blob);
        checkTexturePixelBudget(pixels, context.locale);
        if (typeof createImageBitmap === "function") {
          const bitmap = await createImageBitmap(blob, { imageOrientation: "none", premultiplyAlpha: "none" });
          if (context.signal.aborted) {
            bitmap.close();
            context.signal.throwIfAborted();
          }
          const texture = new Texture(bitmap);
          texture.colorSpace = SRGBColorSpace;
          texture.flipY = false;
          texture.wrapS = RepeatWrapping;
          texture.wrapT = RepeatWrapping;
          texture.needsUpdate = true;
          createdTextures.push(texture);
        } else {
          createdTextures.push(null);
        }
      } catch (error) {
        if (context.signal.aborted || error instanceof RangeError || (error instanceof ViewerError && error.code === "resource-limit")) {
          throw error;
        }
        missingImages++;
        createdTextures.push(null);
      }
    }

    for (const matDef of scene.materials) {
      const map = matDef.textureIndex >= 0 ? createdTextures[matDef.textureIndex] ?? null : null;
      const material = new MeshStandardMaterial({
        metalness: matDef.metallic,
        roughness: matDef.roughness,
        side: matDef.doubleSided ? DoubleSide : FrontSide,
        opacity: matDef.baseColor[3],
        transparent: matDef.alphaMode === "BLEND",
        depthWrite: matDef.alphaMode !== "BLEND",
        alphaTest: matDef.alphaMode === "MASK" && map ? matDef.alphaCutoff : 0,
        map,
      });
      material.color.setRGB(matDef.baseColor[0], matDef.baseColor[1], matDef.baseColor[2]);
      createdMaterials.push(material);
    }
    if (createdMaterials.length === 0) {
      createdMaterials.push(new MeshStandardMaterial({ color: 0xcccccc, roughness: 0.8, metalness: 0 }));
    }

    for (const resource of scene.resources) {
      addResource(root, resource, createdMaterials);
    }

    context.signal.throwIfAborted();
    const note = selectMessages(context.locale, {
      en: "SketchUp geometry preview; annotations, styles and saved views are not reproduced.",
      "zh-CN": "SketchUp 几何预览；不复现标注、样式与保存视图。",
    });
    const textureNote = scene.texturesOmitted ? selectMessages(context.locale, {
      en: "Textures were omitted to stay within memory limits; material colors remain visible.",
      "zh-CN": "模型纹理超出内存预算已省略；材质颜色与几何仍可查看。",
    }) : missingImages > 0 ? selectMessages(context.locale, {
      en: "Some textures are missing or unsupported; geometry remains visible.",
      "zh-CN": "部分纹理缺失或不受支持；几何仍可查看。",
    }) : undefined;
    return {
      root,
      units: "m",
      description: [note, textureNote].filter(Boolean).join(" "),
    };
  } catch (error) {
    for (const tex of createdTextures) {
      if (!tex) continue;
      if (typeof ImageBitmap !== "undefined" && tex.image instanceof ImageBitmap) tex.image.close();
      tex.dispose();
    }
    for (const mat of createdMaterials) mat.dispose();
    disposeObject(root);
    throw error;
  }
}

export async function loadSkp(source: Blob | ArrayBuffer, context: OpenViewerContext): Promise<Rendering3dDocument> {
  const { signal } = context;
  const scene = await new Promise<ParsedSkpScene>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const worker = new Worker(new URL("./skp.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => { clearTimeout(timeout); signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new ViewerError("resource-limit", skpLimitMessage(context.locale, { metric: "time", actual: 120, limit: 120, unit: "s" })));
    }, SKP_TIMEOUT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<SkpWorkerMessage>) => {
      if (data.type === "progress") {
        context.reportProgress({ stage: "parsing", message: progressMessage(context.locale, data.stage, data.current) });
        return;
      }
      cleanup();
      if (data.error === "resource-limit") {
        reject(new ViewerError("resource-limit", data.detail
          ? skpLimitMessage(context.locale, data.detail)
          : selectMessages(context.locale, {
            en: "The SketchUp parser exhausted its memory or recursion capacity.",
            "zh-CN": "SketchUp 解析器耗尽了内存或递归容量。",
          })));
      } else if (data.error === "runtime-unavailable") {
        reject(new ViewerError("runtime-unavailable", data.message || "SKP parser runtime error"));
      } else if (data.error || !data.scene) {
        reject(new Error(data.message || "Invalid SKP"));
      } else {
        resolve(data.scene);
      }
    };
    worker.onerror = (event) => { cleanup(); reject(new ViewerError("runtime-unavailable", event?.message || "SKP worker failed")); };
    try {
      if (source instanceof ArrayBuffer) worker.postMessage(source, [source]);
      else worker.postMessage(source);
    } catch (error) { cleanup(); reject(error); }
  });
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  return buildSkpDocument(scene, context);
}
