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
import { disposeObject, inspectObject } from "@anyfile/rendering-3d";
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

const UNSUPPORTED_EXTENSIONS = new Set([
  "KHR_draco_mesh_compression",
  "EXT_meshopt_compression",
  "KHR_texture_basisu",
]);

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

  if (json.extensionsRequired?.some((name: string) => UNSUPPORTED_EXTENSIONS.has(name))) {
    throw new Error("Compressed glTF requires an unavailable decoder");
  }

  // Pre-resolve non-GLB buffers (data URIs decoded in Worker, relative URIs fetched via resolver).
  const resolvedBuffers = new Map<number, ArrayBuffer>();
  for (const [index, entry] of (json.buffers ?? []).entries()) {
    if (entry.uri === undefined || (binary && index === 0 && entry.uri === "")) {
      if (binary && index === 0 && hasBinChunk) continue;
      if (entry.byteLength === 0) {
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
          const { bytes, mime } = decodeDataUri(entry.uri, /^image\/(?:png|jpe?g|webp)$/i);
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

  const manager = new LoadingManager();
  manager.setURLModifier(() => { throw new Error("Network blocked"); });

  const deferredImages: DeferredGltfImage[] = [];
  const loader = new GLTFLoader(manager);
  loader.register((parser: GLTFParser) => ({
    name: "ANYFILE_worker_io",
    loadBufferView(bufferViewIndex: number) {
      const bv = parser.json.bufferViews?.[bufferViewIndex];
      if (!bv) return Promise.reject(new Error("Missing bufferView"));
      const offset = bv.byteOffset ?? 0;
      const length = bv.byteLength;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) {
        return Promise.reject(new Error("Invalid bufferView range"));
      }
      if (bv.buffer === 0 && binary && hasBinChunk && !resolvedBuffers.has(0)) {
        if (offset + length > binDataLength) return Promise.reject(new Error("Invalid bufferView range"));
        return readSlice(source, binDataStart + offset, binDataStart + offset + length).then((slice) => {
          if (slice.byteOffset === 0 && slice.byteLength === slice.buffer.byteLength) {
            return slice.buffer as ArrayBuffer;
          }
          return slice.slice().buffer as ArrayBuffer;
        });
      }
      const buf = resolvedBuffers.get(bv.buffer);
      if (!buf || offset + length > buf.byteLength) return Promise.reject(new Error("Invalid bufferView range"));
      return Promise.resolve(buf.slice(offset, offset + length));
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

  // Promote EXT_texture_webp / EXT_texture_avif sources so built-in GLTFLoader plugins do not
  // attempt Worker-side ImageBitmapLoader fetches against the blocked LoadingManager.
  for (const textureDef of json.textures ?? []) {
    const ext = textureDef.extensions;
    if (!ext) continue;
    const webpSource = ext.EXT_texture_webp?.source;
    const avifSource = ext.EXT_texture_avif?.source;
    if (webpSource !== undefined) {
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
