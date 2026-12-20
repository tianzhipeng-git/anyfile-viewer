import { ObjectLoader, Texture, type Material, type Object3D } from "three";
import { disposeObject, type Rendering3dDocument } from "@anyfile/rendering-3d";
import { ViewerError, selectMessages, type OpenViewerContext } from "@anyfile/viewer-protocol";
import { decodeKtx2ToRgba, isKtx2Bytes } from "./gltf-ktx2";
import type { ParsedGltfResult } from "./gltf-parse";
import { checkTexturePixelBudget, imagePixels } from "./image-budget";
import { parseInMeshWorker } from "./mesh-client";
import { localResources, resourcePath } from "./resources";
import { attachTransferableGeometries } from "./transfer-geometry";

export async function loadGltf(source: Blob | ArrayBuffer, context: OpenViewerContext): Promise<Rendering3dDocument> {
  const copy = selectMessages(context.locale, {
    en: { missing: "A related model resource is missing. Open its containing folder.", limit: "Related resources exceed the size limit." },
    "zh-CN": { missing: "模型缺少关联资源，请打开所在文件夹。", limit: "关联资源超过大小上限。" },
  });
  let bufferBytes = 0;

  const parsed = await parseInMeshWorker<ParsedGltfResult>("gltf", source, context.signal, {
    resolveBuffer: async (uri: string) => {
      context.signal.throwIfAborted();
      const file = await context.workspace?.open(resourcePath(uri), { signal: context.signal });
      if (!file) throw new ViewerError("missing-related-file", copy.missing);
      bufferBytes += file.size;
      if (bufferBytes > 128 * 1024 * 1024) throw new ViewerError("resource-limit", copy.limit);
      return file.arrayBuffer();
    },
  });
  context.signal.throwIfAborted();
  return buildGltfDocument(parsed, context);
}

export async function buildGltfDocument(
  parsed: ParsedGltfResult,
  context: OpenViewerContext,
): Promise<Rendering3dDocument> {
  const resources = localResources(context);
  let root: Object3D | undefined;
  try {
    root = new ObjectLoader(resources.manager).parse(parsed.json);
    attachTransferableGeometries(root, parsed.geometries);

    const textures = new Map<string, { texture: Texture; uses: { material: Material; key: string }[] }>();
    root.traverse((object) => {
      const materials = (object as Object3D & { material?: Material | Material[] }).material;
      for (const material of [materials].flat()) {
        if (!material) continue;
        for (const [key, value] of Object.entries(material)) {
          if (value instanceof Texture) {
            if (!textures.has(value.uuid)) textures.set(value.uuid, { texture: value, uses: [] });
            textures.get(value.uuid)!.uses.push({ material, key });
          }
        }
      }
    });

    let pixels = 0;
    let missingImages = parsed.missingImages;
    for (const [id, { texture, uses }] of textures) {
      try {
        context.signal.throwIfAborted();
        const imageId = typeof texture.userData?.__afImageId === "string" ? texture.userData.__afImageId : id;
        const image = parsed.images.find((entry) => entry.id === imageId);
        if (!image || image.invalid) throw new Error("Missing image");
        const blob = image.blob ?? await (await fetch(await resources.prepare(image.uri!, true), { signal: context.signal })).blob();
        pixels += await imagePixels(blob);
        checkTexturePixelBudget(pixels, context.locale);
        const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
        if (isKtx2Bytes(head)) {
          const decoded = await decodeKtx2ToRgba(new Uint8Array(await blob.arrayBuffer()));
          context.signal.throwIfAborted();
          const imageData = typeof ImageData === "function"
            ? new ImageData(decoded.data, decoded.width, decoded.height)
            : { data: decoded.data, width: decoded.width, height: decoded.height };
          if (typeof createImageBitmap === "function" && imageData instanceof ImageData) {
            const bitmap = await createImageBitmap(imageData, { imageOrientation: texture.flipY ? "flipY" : "none", premultiplyAlpha: "none" });
            if (context.signal.aborted) { bitmap.close(); context.signal.throwIfAborted(); }
            texture.image = bitmap;
          } else {
            texture.image = imageData;
          }
          texture.needsUpdate = true;
        } else {
          const bitmap = await createImageBitmap(blob, { imageOrientation: texture.flipY ? "flipY" : "none", premultiplyAlpha: "none" });
          if (context.signal.aborted) { bitmap.close(); context.signal.throwIfAborted(); }
          texture.image = bitmap;
          texture.needsUpdate = true;
        }
      } catch (error) {
        if (context.signal.aborted || error instanceof RangeError || (error instanceof ViewerError && error.code === "resource-limit")) throw error;
        missingImages++;
        for (const { material, key } of uses) {
          (material as unknown as Record<string, unknown>)[key] = null;
          material.needsUpdate = true;
        }
        texture.dispose();
      }
    }

    context.signal.throwIfAborted();
    return {
      root,
      units: "m",
      animations: root.animations,
      description: missingImages
        ? selectMessages(context.locale, { en: "Some textures are missing or unsupported; geometry remains visible.", "zh-CN": "部分纹理缺失或不受支持；几何仍可查看。" })
        : undefined,
    };
  } catch (error) {
    if (root) disposeObject(root);
    throw error;
  } finally {
    resources.dispose();
  }
}
