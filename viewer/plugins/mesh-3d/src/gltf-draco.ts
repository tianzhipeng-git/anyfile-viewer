import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
} from "three";
import { importRuntime } from "@anyfile/runtime-assets";
import type { VendorAssets } from "@anyfile/viewer-protocol";

export const THREE_VENDOR_VERSION = "0.185.1";
export const DRACO_WRAPPER_VENDOR_PATH = `three/${THREE_VENDOR_VERSION}/draco/draco_wasm_wrapper.mjs`;
export const DRACO_WASM_VENDOR_PATH = `three/${THREE_VENDOR_VERSION}/draco/draco_decoder.wasm`;

const MAX_DRACO_POINTS = 6_000_000;
const MAX_DRACO_FACES = 12_000_000;
const MAX_DRACO_DECODED_BYTES = 256 * 1024 * 1024;

type TypedArrayCtor =
  | typeof Float32Array
  | typeof Int8Array
  | typeof Int16Array
  | typeof Int32Array
  | typeof Uint8Array
  | typeof Uint16Array
  | typeof Uint32Array;

const TYPED_ARRAY_MAP: Record<string, TypedArrayCtor> = {
  Float32Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Uint8Array,
  Uint16Array,
  Uint32Array,
};

interface DracoStatus {
  ok(): boolean;
  error_msg(): string;
}

interface DracoAttribute {
  ptr: number;
  num_components(): number;
}

interface DracoGeometry {
  ptr: number;
  num_points(): number;
  num_faces?(): number;
}

interface DracoDecoderInstance {
  GetEncodedGeometryType(data: Int8Array): number;
  DecodeArrayToMesh(data: Int8Array, byteLength: number, mesh: DracoGeometry): DracoStatus;
  DecodeArrayToPointCloud(data: Int8Array, byteLength: number, cloud: DracoGeometry): DracoStatus;
  GetAttributeByUniqueId(geometry: DracoGeometry, id: number): DracoAttribute;
  GetTrianglesUInt32Array(geometry: DracoGeometry, byteLength: number, ptr: number): boolean;
  GetAttributeDataArrayForAllPoints(
    geometry: DracoGeometry,
    attribute: DracoAttribute,
    dataType: number,
    byteLength: number,
    ptr: number,
  ): boolean;
}

interface DracoModule {
  Decoder: new () => DracoDecoderInstance;
  Mesh: new () => DracoGeometry;
  PointCloud: new () => DracoGeometry;
  HEAPF32: Float32Array;
  TRIANGULAR_MESH: number;
  POINT_CLOUD: number;
  DT_FLOAT32: number;
  DT_INT8: number;
  DT_INT16: number;
  DT_INT32: number;
  DT_UINT8: number;
  DT_UINT16: number;
  DT_UINT32: number;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  destroy(obj: unknown): void;
}

type DracoFactory = (options: {
  locateFile?: (path: string) => string;
  wasmBinary?: Uint8Array;
  onModuleLoaded?: (module: DracoModule) => void;
  onAbort?: (reason: unknown) => void;
}) => Promise<DracoModule>;

let cachedModule: Promise<DracoModule> | undefined;

function browserVendorUrl(path: string): string {
  const base = typeof location !== "undefined" && location.origin && location.origin !== "null" ? location.origin : "";
  return `${base}/vendor/${path}`;
}

export function loadDracoModule(vendor?: VendorAssets): Promise<DracoModule> {
  if (vendor) {
    return instantiateDraco(vendor);
  }
  cachedModule ??= instantiateDraco().catch((error) => {
    cachedModule = undefined;
    throw error;
  });
  return cachedModule;
}

async function instantiateDraco(vendor?: VendorAssets): Promise<DracoModule> {
  const wrapperUrl = vendor ? await vendor.url(DRACO_WRAPPER_VENDOR_PATH) : browserVendorUrl(DRACO_WRAPPER_VENDOR_PATH);
  const wasmBinary = vendor ? await vendor.bytes(DRACO_WASM_VENDOR_PATH) : undefined;
  const { default: createDraco } = await importRuntime<{ default: DracoFactory }>(wrapperUrl);
  return new Promise<DracoModule>((resolve, reject) => {
    const options: Parameters<DracoFactory>[0] = {
      onModuleLoaded: resolve,
      onAbort: (reason) => reject(new Error(`Draco decoder aborted: ${String(reason)}`)),
    };
    if (wasmBinary) {
      options.wasmBinary = wasmBinary;
    } else {
      const wasmUrl = browserVendorUrl(DRACO_WASM_VENDOR_PATH);
      options.locateFile = () => wasmUrl;
    }
    createDraco(options).catch(reject);
  });
}

function getDracoDataType(draco: DracoModule, TypedArray: TypedArrayCtor): number {
  switch (TypedArray) {
    case Float32Array: return draco.DT_FLOAT32;
    case Int8Array: return draco.DT_INT8;
    case Int16Array: return draco.DT_INT16;
    case Int32Array: return draco.DT_INT32;
    case Uint8Array: return draco.DT_UINT8;
    case Uint16Array: return draco.DT_UINT16;
    case Uint32Array: return draco.DT_UINT32;
    default: throw new Error("Unsupported Draco attribute TypedArray");
  }
}

function decodeDracoBuffer(
  draco: DracoModule,
  buffer: ArrayBuffer,
  attributeIDs: Record<string, number>,
  attributeTypes: Record<string, string>,
): BufferGeometry {
  const decoder = new draco.Decoder();
  let dracoGeometry: DracoGeometry | undefined;
  let status: DracoStatus | undefined;

  try {
    const input = new Int8Array(buffer);
    const geometryType = decoder.GetEncodedGeometryType(input);
    if (geometryType === draco.TRIANGULAR_MESH) {
      dracoGeometry = new draco.Mesh();
      status = decoder.DecodeArrayToMesh(input, input.byteLength, dracoGeometry);
    } else if (geometryType === draco.POINT_CLOUD) {
      dracoGeometry = new draco.PointCloud();
      status = decoder.DecodeArrayToPointCloud(input, input.byteLength, dracoGeometry);
    } else {
      throw new Error("Unsupported Draco geometry type");
    }

    if (!status.ok() || dracoGeometry.ptr === 0) {
      throw new Error(`Draco decoding failed: ${status.error_msg()}`);
    }

    const numPoints = dracoGeometry.num_points();
    if (!Number.isSafeInteger(numPoints) || numPoints < 0 || numPoints > MAX_DRACO_POINTS) {
      throw new RangeError("Draco vertex budget");
    }

    const geometry = new BufferGeometry();
    let totalDecodedBytes = 0;

    for (const [attributeName, uniqueId] of Object.entries(attributeIDs)) {
      const TypedArray = TYPED_ARRAY_MAP[attributeTypes[attributeName] ?? "Float32Array"];
      if (!TypedArray) throw new Error(`Unsupported Draco attribute type: ${attributeTypes[attributeName]}`);
      const attribute = decoder.GetAttributeByUniqueId(dracoGeometry, uniqueId);
      if (!attribute || attribute.ptr === 0) {
        throw new Error(`Missing Draco attribute ${attributeName} (${uniqueId})`);
      }

      const itemSize = attribute.num_components();
      if (itemSize <= 0 || itemSize > 16) throw new Error("Invalid Draco attribute component count");
      const srcByteStride = itemSize * TypedArray.BYTES_PER_ELEMENT;
      const dstByteStride = Math.ceil(srcByteStride / 4) * 4;
      const dstStride = dstByteStride / TypedArray.BYTES_PER_ELEMENT;
      const srcByteLength = numPoints * srcByteStride;
      const dstByteLength = numPoints * dstByteStride;

      totalDecodedBytes += dstByteLength;
      if (totalDecodedBytes > MAX_DRACO_DECODED_BYTES) {
        throw new RangeError("Draco buffer budget");
      }

      const ptr = draco._malloc(srcByteLength);
      if (!ptr && srcByteLength > 0) throw new RangeError("Draco WASM allocation failed");
      let dstArray: InstanceType<TypedArrayCtor>;
      try {
        const ok = decoder.GetAttributeDataArrayForAllPoints(
          dracoGeometry,
          attribute,
          getDracoDataType(draco, TypedArray),
          srcByteLength,
          ptr,
        );
        if (!ok) throw new Error(`Failed to read Draco attribute ${attributeName}`);
        const srcArray = new TypedArray(draco.HEAPF32.buffer as ArrayBuffer, ptr, srcByteLength / TypedArray.BYTES_PER_ELEMENT);
        if (srcByteStride === dstByteStride) {
          dstArray = srcArray.slice();
        } else {
          dstArray = new TypedArray(dstByteLength / TypedArray.BYTES_PER_ELEMENT);
          let dstOffset = 0;
          for (let i = 0; i < numPoints; i++) {
            for (let j = 0; j < itemSize; j++) {
              dstArray[dstOffset + j] = srcArray[i * itemSize + j];
            }
            dstOffset += dstStride;
          }
        }
      } finally {
        if (ptr) draco._free(ptr);
      }

      if (itemSize === dstStride) {
        geometry.setAttribute(attributeName, new BufferAttribute(dstArray, itemSize));
      } else {
        const interleaved = new InterleavedBuffer(dstArray, dstStride);
        geometry.setAttribute(attributeName, new InterleavedBufferAttribute(interleaved, itemSize, 0));
      }
    }

    if (geometryType === draco.TRIANGULAR_MESH && dracoGeometry.num_faces) {
      const numFaces = dracoGeometry.num_faces();
      if (!Number.isSafeInteger(numFaces) || numFaces < 0 || numFaces > MAX_DRACO_FACES) {
        throw new RangeError("Draco face budget");
      }
      const numIndices = numFaces * 3;
      const byteLength = numIndices * 4;
      totalDecodedBytes += byteLength;
      if (totalDecodedBytes > MAX_DRACO_DECODED_BYTES) {
        throw new RangeError("Draco index buffer budget");
      }
      const ptr = draco._malloc(byteLength);
      if (!ptr && byteLength > 0) throw new RangeError("Draco WASM index allocation failed");
      try {
        const ok = decoder.GetTrianglesUInt32Array(dracoGeometry, byteLength, ptr);
        if (!ok) throw new Error("Failed to read Draco triangle indices");
        const index = new Uint32Array(draco.HEAPF32.buffer, ptr, numIndices).slice();
        geometry.setIndex(new BufferAttribute(index, 1));
      } finally {
        if (ptr) draco._free(ptr);
      }
    }

    return geometry;
  } finally {
    if (status) draco.destroy(status);
    if (dracoGeometry) draco.destroy(dracoGeometry);
    draco.destroy(decoder);
  }
}

/**
 * Lightweight DRACOLoader-compatible adapter for GLTFLoader.setDRACOLoader().
 * Runs directly in the caller's execution context (mesh Worker or Node extractor)
 * without spawning nested Workers.
 */
export function createGltfDracoLoader(vendor?: VendorAssets) {
  return {
    preload() {
      void loadDracoModule(vendor).catch(() => {});
      return this;
    },
    decodeDracoFile(
      buffer: ArrayBuffer,
      onLoad: (geometry: BufferGeometry) => void,
      attributeIDs: Record<string, number>,
      attributeTypes: Record<string, string>,
      _vertexColorSpace?: string,
      onError?: (error: unknown) => void,
    ) {
      loadDracoModule(vendor)
        .then((draco) => decodeDracoBuffer(draco, buffer, attributeIDs, attributeTypes))
        .then(onLoad, (error) => {
          if (onError) onError(error);
        });
    },
  };
}
