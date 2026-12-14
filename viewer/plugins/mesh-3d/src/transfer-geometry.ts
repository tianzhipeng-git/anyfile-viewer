import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBufferAttribute,
  type Object3D,
  type TypedArray,
} from "three";

export interface TransferableAttribute {
  array: TypedArray;
  itemSize: number;
  normalized: boolean;
}

export interface TransferableGeometry {
  uuid: string;
  attributes: Record<string, TransferableAttribute>;
  index?: TransferableAttribute;
  groups: { start: number; count: number; materialIndex?: number }[];
  drawRange: { start: number; count: number };
  morphAttributes?: Record<string, TransferableAttribute[]>;
  morphTargetsRelative?: boolean;
}

function serializeAttribute(attr: BufferAttribute | InterleavedBufferAttribute): TransferableAttribute {
  if (attr instanceof InterleavedBufferAttribute) {
    const count = attr.count;
    const itemSize = attr.itemSize;
    const dense = new Float32Array(count * itemSize);
    for (let i = 0; i < count; i++) {
      const base = i * itemSize;
      if (itemSize >= 1) dense[base] = attr.getX(i);
      if (itemSize >= 2) dense[base + 1] = attr.getY(i);
      if (itemSize >= 3) dense[base + 2] = attr.getZ(i);
      if (itemSize >= 4) dense[base + 3] = attr.getW(i);
    }
    return { array: dense, itemSize, normalized: attr.normalized };
  }
  return { array: attr.array, itemSize: attr.itemSize, normalized: attr.normalized };
}

function collectBuffer(array: TypedArray, seen: Set<ArrayBuffer>, transferables: Transferable[]): void {
  const buf = array.buffer;
  if (buf instanceof ArrayBuffer && !seen.has(buf)) {
    seen.add(buf);
    transferables.push(buf);
  }
}

export function extractTransferableGeometries(root: Object3D): {
  geometries: TransferableGeometry[];
  transferables: Transferable[];
  restore: () => void;
} {
  const geometries: TransferableGeometry[] = [];
  const transferables: Transferable[] = [];
  const seenBuffers = new Set<ArrayBuffer>();
  const stubs = new Map<string, BufferGeometry>();
  const swaps: { target: Object3D & { geometry: BufferGeometry }; original: BufferGeometry }[] = [];

  root.traverse((object) => {
    const withGeo = object as Object3D & { geometry?: BufferGeometry };
    const geo = withGeo.geometry;
    if (!(geo instanceof BufferGeometry)) return;

    let stub = stubs.get(geo.uuid);
    if (!stub) {
      const attributes: Record<string, TransferableAttribute> = {};
      for (const [name, attr] of Object.entries(geo.attributes)) {
        const serialized = serializeAttribute(attr);
        attributes[name] = serialized;
        collectBuffer(serialized.array, seenBuffers, transferables);
      }

      let index: TransferableAttribute | undefined;
      if (geo.index) {
        index = serializeAttribute(geo.index);
        collectBuffer(index.array, seenBuffers, transferables);
      }

      let morphAttributes: Record<string, TransferableAttribute[]> | undefined;
      const morphMap = geo.morphAttributes as Record<string, (BufferAttribute | InterleavedBufferAttribute)[] | undefined>;
      const morphKeys = Object.keys(morphMap);
      if (morphKeys.length > 0) {
        morphAttributes = {};
        for (const key of morphKeys) {
          const list = morphMap[key];
          if (!list) continue;
          morphAttributes[key] = list.map((attr) => {
            const serialized = serializeAttribute(attr);
            collectBuffer(serialized.array, seenBuffers, transferables);
            return serialized;
          });
        }
      }

      geometries.push({
        uuid: geo.uuid,
        attributes,
        index,
        groups: geo.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex })),
        drawRange: { start: geo.drawRange.start, count: geo.drawRange.count },
        morphAttributes,
        morphTargetsRelative: geo.morphTargetsRelative || undefined,
      });

      stub = new BufferGeometry();
      stub.uuid = geo.uuid;
      stubs.set(geo.uuid, stub);
    }

    swaps.push({ target: withGeo as Object3D & { geometry: BufferGeometry }, original: geo });
    withGeo.geometry = stub;
  });

  const restore = () => {
    for (const { target, original } of swaps) target.geometry = original;
    for (const stub of stubs.values()) stub.dispose();
  };

  return { geometries, transferables, restore };
}

export function attachTransferableGeometries(root: Object3D, geometries: TransferableGeometry[]): void {
  if (!geometries.length) return;
  const map = new Map<string, BufferGeometry>();
  for (const data of geometries) {
    const geo = new BufferGeometry();
    geo.uuid = data.uuid;
    for (const [name, attr] of Object.entries(data.attributes)) {
      geo.setAttribute(name, new BufferAttribute(attr.array, attr.itemSize, attr.normalized));
    }
    if (data.index) {
      geo.setIndex(new BufferAttribute(data.index.array, data.index.itemSize, data.index.normalized));
    }
    for (const group of data.groups) geo.addGroup(group.start, group.count, group.materialIndex);
    geo.setDrawRange(data.drawRange.start, data.drawRange.count);
    if (data.morphAttributes) {
      const morphMap = geo.morphAttributes as Record<string, (BufferAttribute | InterleavedBufferAttribute)[]>;
      for (const [key, list] of Object.entries(data.morphAttributes)) {
        morphMap[key] = list.map((attr) => new BufferAttribute(attr.array, attr.itemSize, attr.normalized));
      }
      if (data.morphTargetsRelative) geo.morphTargetsRelative = true;
    }
    map.set(data.uuid, geo);
  }

  root.traverse((object) => {
    const withGeo = object as Object3D & { geometry?: BufferGeometry };
    if (!(withGeo.geometry instanceof BufferGeometry)) return;
    const real = map.get(withGeo.geometry.uuid);
    if (!real) return;
    withGeo.geometry.dispose();
    withGeo.geometry = real;
  });
}
