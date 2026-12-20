import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LoadingManager,
  MirroredRepeatWrapping,
  NearestFilter,
  NearestMipmapLinearFilter,
  NearestMipmapNearestFilter,
  RepeatWrapping,
  Texture,
  type MagnificationTextureFilter,
  type MinificationTextureFilter,
  type Object3DJSON,
  type Wrapping,
} from "three";
import { GLTFLoader, type GLTFParser } from "three/addons/loaders/GLTFLoader.js";
import type { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
import type { VendorAssets } from "@anyfile/viewer-protocol";
import { createGltfDracoLoader } from "./gltf-draco";
import { validateNodeGraph } from "./gltf-structure";
import { extractTransferableGeometries, type TransferableGeometry } from "./transfer-geometry";
import { forEachChunk, readSlice, sourceByteLength, type StreamSource } from "./typed-buffers";

export interface DeferredGltfImage {
  id: string;
  uri?: string;
  blob?: Blob;
  invalid?: boolean;
}

export interface ParsedGltfResult {
  json: Object3DJSON;
  geometries: TransferableGeometry[];
  images: DeferredGltfImage[];
  missingImages: number;
}

export type ExternalBufferResolver = (uri: string) => Promise<ArrayBuffer>;

export interface ParseGltfOptions {
  readonly vendor?: VendorAssets;
}

interface MeshoptBufferViewExt {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride: number;
  count: number;
  mode: "ATTRIBUTES" | "TRIANGLES" | "INDICES";
  filter?: "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR";
}

const MAX_MESHOPT_DECODED_BYTES = 256 * 1024 * 1024;

const WRAP_MAP: Record<number, Wrapping> = {
  33071: ClampToEdgeWrapping,
  33648: MirroredRepeatWrapping,
  10497: RepeatWrapping,
};

const MAG_FILTER_MAP: Record<number, MagnificationTextureFilter> = {
  9728: NearestFilter,
  9729: LinearFilter,
};

const MIN_FILTER_MAP: Record<number, MinificationTextureFilter> = {
  9728: NearestFilter,
  9729: LinearFilter,
  9984: NearestMipmapNearestFilter,
  9985: LinearMipmapNearestFilter,
  9986: NearestMipmapLinearFilter,
  9987: LinearMipmapLinearFilter,
};

function usesDracoCompression(json: {
  extensionsUsed?: unknown;
  extensionsRequired?: unknown;
  meshes?: { primitives?: { extensions?: Record<string, unknown> }[] }[];
}): boolean {
  if (Array.isArray(json.extensionsUsed) && json.extensionsUsed.includes("KHR_draco_mesh_compression")) return true;
  if (Array.isArray(json.extensionsRequired) && json.extensionsRequired.includes("KHR_draco_mesh_compression")) return true;
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.extensions?.KHR_draco_mesh_compression) return true;
    }
  }
  return false;
}

function decodeDataUri(uri: string, allowedMime: RegExp): { bytes: Uint8Array; mime: string } {
  const comma = uri.indexOf(",");
  if (comma < 0) throw new Error("Unsupported data URI");
  const header = uri.slice(0, comma);
  const match = /^data:([^;,]+)(?:;[^;,]+)*;base64$/i.exec(header);
  if (!match || !allowedMime.test(match[1])) throw new Error("Unsupported data URI");
  const payload = uri.slice(comma + 1);
  if (payload.length > 90_000_000) throw new RangeError("Data URI budget");
  const binary = atob(payload.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const normalizedMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  return { bytes, mime: normalizedMime };
}

async function decodeUtf8Chunked(source: StreamSource): Promise<string> {
  const decoder = new TextDecoder("utf-8");
  const parts: string[] = [];
  await forEachChunk(source, (chunk) => {
    parts.push(decoder.decode(chunk, { stream: true }));
  });
  parts.push(decoder.decode());
  return parts.join("");
}

export async function parseGltfStreaming(
  source: StreamSource,
  resolveBuffer: ExternalBufferResolver,
  options?: ParseGltfOptions,
): Promise<{ result: ParsedGltfResult; transferables: Transferable[] }> {
  const totalSize = sourceByteLength(source);
  const head = await readSlice(source, 0, Math.min(20, totalSize));
  const headView = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const binary = head.byteLength >= 12 && headView.getUint32(0, true) === 0x46546c67;

  let jsonText: string;
  let binDataStart = 0;
  let binDataLength = 0;
  let hasBinChunk = false;

  if (binary) {
    if (head.byteLength < 20 || headView.getUint32(4, true) !== 2 || headView.getUint32(16, true) !== 0x4e4f534a) {
      throw new Error("Invalid GLB");
    }
    const declaredLength = headView.getUint32(8, true);
    if (declaredLength < 20 || declaredLength > totalSize) throw new Error("Invalid GLB");
    const jsonLength = headView.getUint32(12, true);
    if (20 + jsonLength > declaredLength || jsonLength > 16 * 1024 * 1024) throw new RangeError("GLB JSON chunk budget");
    const jsonBytes = await readSlice(source, 20, 20 + jsonLength);
    // Some real-world GLB writers pad the JSON chunk with NUL bytes instead of ASCII spaces.
    jsonText = new TextDecoder("utf-8").decode(jsonBytes).replace(/\0+$/, "");

    let chunkOffset = 20 + jsonLength;
    while (chunkOffset + 8 <= declaredLength) {
      const chunkHeader = await readSlice(source, chunkOffset, chunkOffset + 8);
      const chunkView = new DataView(chunkHeader.buffer, chunkHeader.byteOffset, chunkHeader.byteLength);
      const chunkLength = chunkView.getUint32(0, true);
      const chunkType = chunkView.getUint32(4, true);
      const chunkDataStart = chunkOffset + 8;
      if (chunkDataStart + chunkLength > declaredLength) throw new Error("Invalid GLB binary chunk");
      if (chunkType === 0x004e4942 && !hasBinChunk) {
        binDataLength = chunkLength;
        binDataStart = chunkDataStart;
        hasBinChunk = true;
      }
      chunkOffset = chunkDataStart + chunkLength;
    }
  } else {
    jsonText = await decodeUtf8Chunked(source);
  }

  const json = JSON.parse(jsonText);
  if (typeof json.asset?.version !== "string" || !/^2(?:\.\d+)*$/.test(json.asset.version)) {
    throw new Error("Unsupported glTF version");
  }
  if ((json.nodes?.length ?? 0) > 16384 || (json.accessors?.length ?? 0) > 65536) throw new RangeError("glTF structure budget");
  validateNodeGraph(
    json.nodes ?? [],
    (json.scenes ?? []).flatMap((scene: { nodes?: number[] }) => scene.nodes ?? []),
  );

  let elements = 0;
  for (const accessor of json.accessors ?? []) {
    if (!Number.isSafeInteger(accessor.count) || accessor.count < 0) throw new Error("Invalid accessor");
    elements += accessor.count;
  }
  if (elements > 20_000_000) throw new RangeError("glTF accessor budget");

  // Pre-resolve non-GLB buffers (data URIs decoded in Worker, relative URIs fetched via resolver).
  const resolvedBuffers = new Map<number, ArrayBuffer>();
  for (const [index, entry] of (json.buffers ?? []).entries()) {
    const isMeshoptFallback = Boolean(
      entry.extensions?.EXT_meshopt_compression?.fallback
      || entry.extensions?.KHR_meshopt_compression?.fallback,
    );
    if (entry.uri === undefined || (binary && index === 0 && entry.uri === "")) {
      if (binary && index === 0 && hasBinChunk) continue;
      if (isMeshoptFallback || entry.byteLength === 0) {
        resolvedBuffers.set(index, new ArrayBuffer(0));
        continue;
      }
      throw new Error("Missing GLB binary buffer");
    }
    if (typeof entry.uri !== "string") throw new Error("Invalid buffer URI");
    if (entry.uri.startsWith("data:")) {
      const { bytes } = decodeDataUri(entry.uri, /^application\/(?:octet-stream|gltf-buffer)$/i);
      resolvedBuffers.set(index, bytes.buffer as ArrayBuffer);
    } else {
      resolvedBuffers.set(index, await resolveBuffer(entry.uri));
    }
  }

  // Extract deferred image records without decoding pixels in the Worker.
  const imageRecords = new Map<number, { uri?: string; blob?: Blob; invalid?: boolean }>();
  for (const [imageIndex, entry] of (json.images ?? []).entries()) {
    try {
      if (typeof entry.uri === "string" && entry.uri) {
        if (entry.uri.startsWith("data:")) {
          const { bytes, mime } = decodeDataUri(entry.uri, /^image\/(?:png|jpe?g|webp|ktx2)$/i);
          imageRecords.set(imageIndex, { blob: new Blob([bytes.buffer as ArrayBuffer], { type: mime }) });
        } else {
          imageRecords.set(imageIndex, { uri: entry.uri });
        }
      } else if (entry.bufferView !== undefined) {
        const bv = json.bufferViews?.[entry.bufferView];
        if (!bv) throw new Error("Missing image bufferView");
        const offset = bv.byteOffset ?? 0;
        const length = bv.byteLength;
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) {
          throw new Error("Invalid image range");
        }
        let slice: Uint8Array;
        if (bv.buffer === 0 && binary && hasBinChunk && !resolvedBuffers.has(0)) {
          if (offset + length > binDataLength) throw new Error("Invalid image range");
          slice = await readSlice(source, binDataStart + offset, binDataStart + offset + length);
        } else {
          const buf = resolvedBuffers.get(bv.buffer);
          if (!buf || offset + length > buf.byteLength) throw new Error("Invalid image range");
          slice = new Uint8Array(buf, offset, length);
        }
        const copy = slice.slice();
        imageRecords.set(imageIndex, { blob: new Blob([copy.buffer], { type: entry.mimeType || "application/octet-stream" }) });
      } else {
        imageRecords.set(imageIndex, { invalid: true });
      }
    } catch (error) {
      if (error instanceof RangeError) throw error;
      imageRecords.set(imageIndex, { invalid: true });
    }
  }

  // Intercept EXT_meshopt_compression / KHR_meshopt_compression bufferViews so we stream slices
  // directly from the GLB binary chunk or resolved buffers without invoking GLTFLoader.loadBuffer().
  const meshoptViews = new Map<number, MeshoptBufferViewExt>();
  for (const [bvIndex, bv] of (json.bufferViews ?? []).entries()) {
    const ext = bv.extensions?.EXT_meshopt_compression ?? bv.extensions?.KHR_meshopt_compression;
    if (ext) {
      meshoptViews.set(bvIndex, ext as MeshoptBufferViewExt);
      delete bv.extensions.EXT_meshopt_compression;
      delete bv.extensions.KHR_meshopt_compression;
    }
  }

  async function readBufferSlice(bufferIndex: number, offset: number, length: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) {
      throw new Error("Invalid bufferView range");
    }
    if (bufferIndex === 0 && binary && hasBinChunk && !resolvedBuffers.has(0)) {
      if (offset + length > binDataLength) throw new Error("Invalid bufferView range");
      return readSlice(source, binDataStart + offset, binDataStart + offset + length);
    }
    const buf = resolvedBuffers.get(bufferIndex);
    if (!buf || offset + length > buf.byteLength) throw new Error("Invalid bufferView range");
    return new Uint8Array(buf, offset, length);
  }

  let decodedMeshoptBytes = 0;
  let meshoptPromise: Promise<typeof import("three/addons/libs/meshopt_decoder.module.js").MeshoptDecoder> | undefined;
  function getMeshoptDecoder() {
    meshoptPromise ??= import("three/addons/libs/meshopt_decoder.module.js").then(async ({ MeshoptDecoder }) => {
      await MeshoptDecoder.ready;
      return MeshoptDecoder;
    });
    return meshoptPromise;
  }

  const manager = new LoadingManager();
  manager.setURLModifier(() => { throw new Error("Network blocked"); });

  const deferredImages: DeferredGltfImage[] = [];
  const loader = new GLTFLoader(manager);
  if (usesDracoCompression(json)) {
    loader.setDRACOLoader(createGltfDracoLoader(options?.vendor) as unknown as DRACOLoader);
  }
  loader.register((parser: GLTFParser) => ({
    name: "ANYFILE_worker_io",
    async loadBufferView(bufferViewIndex: number) {
      const meshopt = meshoptViews.get(bufferViewIndex);
      if (meshopt) {
        const count = meshopt.count;
        const stride = meshopt.byteStride;
        const outBytes = count * stride;
        if (!Number.isSafeInteger(count) || !Number.isSafeInteger(stride) || count < 0 || stride <= 0 || !Number.isSafeInteger(outBytes)) {
          throw new Error("Invalid Meshopt bufferView");
        }
        decodedMeshoptBytes += outBytes;
        if (outBytes > MAX_MESHOPT_DECODED_BYTES || decodedMeshoptBytes > MAX_MESHOPT_DECODED_BYTES) {
          throw new RangeError("Meshopt buffer budget");
        }
        const compressed = await readBufferSlice(meshopt.buffer, meshopt.byteOffset ?? 0, meshopt.byteLength);
        const decoder = await getMeshoptDecoder();
        if (!decoder.supported) throw new Error("Meshopt decoder unavailable");
        const target = new Uint8Array(outBytes);
        decoder.decodeGltfBuffer(target, count, stride, compressed, meshopt.mode, meshopt.filter);
        return target.buffer;
      }

      const bv = parser.json.bufferViews?.[bufferViewIndex];
      if (!bv) throw new Error("Missing bufferView");
      const slice = await readBufferSlice(bv.buffer, bv.byteOffset ?? 0, bv.byteLength);
      if (slice.byteOffset === 0 && slice.byteLength === slice.buffer.byteLength && bv.buffer === 0 && binary && hasBinChunk && !resolvedBuffers.has(0)) {
        return slice.buffer as ArrayBuffer;
      }
      return slice.slice().buffer as ArrayBuffer;
    },
    loadTexture(textureIndex: number) {
      const textureDef = parser.json.textures?.[textureIndex];
      const sourceIndex = textureDef?.source;
      const texture = new Texture();
      texture.flipY = false;
      const sampler = textureDef?.sampler !== undefined ? parser.json.samplers?.[textureDef.sampler] : undefined;
      if (sampler) {
        if (sampler.magFilter && MAG_FILTER_MAP[sampler.magFilter]) texture.magFilter = MAG_FILTER_MAP[sampler.magFilter];
        if (sampler.minFilter && MIN_FILTER_MAP[sampler.minFilter]) texture.minFilter = MIN_FILTER_MAP[sampler.minFilter];
        if (sampler.wrapS && WRAP_MAP[sampler.wrapS]) texture.wrapS = WRAP_MAP[sampler.wrapS];
        if (sampler.wrapT && WRAP_MAP[sampler.wrapT]) texture.wrapT = WRAP_MAP[sampler.wrapT];
      }
      const record = sourceIndex !== undefined ? imageRecords.get(sourceIndex) : undefined;
      texture.userData.__afImageId = texture.uuid;
      deferredImages.push({
        id: texture.uuid,
        uri: record?.uri,
        blob: record?.blob,
        invalid: !record || record.invalid,
      });
      return Promise.resolve(texture);
    },
  }));

  // Promote EXT_texture_webp / EXT_texture_avif / KHR_texture_basisu sources so built-in GLTFLoader
  // plugins do not attempt Worker-side fetches against the blocked LoadingManager.
  for (const textureDef of json.textures ?? []) {
    const ext = textureDef.extensions;
    if (!ext) continue;
    const basisuSource = ext.KHR_texture_basisu?.source;
    const webpSource = ext.EXT_texture_webp?.source;
    const avifSource = ext.EXT_texture_avif?.source;
    if (basisuSource !== undefined) {
      textureDef.source = basisuSource;
      delete ext.KHR_texture_basisu;
    } else if (webpSource !== undefined) {
      textureDef.source = webpSource;
      delete ext.EXT_texture_webp;
    } else if (avifSource !== undefined) {
      textureDef.source = avifSource;
      delete ext.EXT_texture_avif;
    }
  }

  // Strip buffer URIs so GLTFLoader never tries to fetch them directly; loadBufferView supplies all data.
  for (const buf of json.buffers ?? []) delete buf.uri;
  const result = await loader.parseAsync(JSON.stringify(json), "");
  const root = result.scene ?? result.scenes?.[0];
  if (!root) throw new Error("Empty glTF scene");
  root.animations = result.animations;

  try {
    inspectObject(root);
    const { geometries, transferables, restore } = extractTransferableGeometries(root);
    const serialized = root.toJSON() as Object3DJSON & { images?: { url: unknown }[] };
    restore();
    for (const image of serialized.images ?? []) image.url = {};
    const missingImages = deferredImages.filter((img) => img.invalid).length;
    return {
      result: { json: serialized, geometries, images: deferredImages, missingImages },
      transferables,
    };
  } finally {
    disposeObject(root);
  }
}
