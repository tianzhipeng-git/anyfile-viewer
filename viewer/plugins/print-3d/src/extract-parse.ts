import { BlobReader, ZipReader, type FileEntry } from "@zip.js/zip.js";
import { Color, Matrix4, Vector3 } from "three";
import { abortError, type ExtractContext } from "@anyfile/viewer-protocol";

import { child, children, number, parseXml } from "./xml";

const VALID_3MF_UNITS = new Set(["micron", "millimeter", "centimeter", "inch", "foot", "meter"]);
const VALID_AMF_UNITS = new Set(["millimeter", "meter", "micron", "inch", "feet"]);

export interface Bounds3D {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface MetadataEntry {
  key: string;
  value: string;
}

export interface MaterialRecord {
  id: string;
  name: string;
  color?: string;
}

export interface ObjectRecord {
  id: string;
  name?: string;
  type?: string;
  vertices: number;
  triangles: number;
  components: number;
  volumes: number;
}

export interface BuildItemRecord {
  objectId: string;
  partNumber?: string;
  transform?: string;
}

export interface Print3dAnalysis {
  format: "3mf" | "amf";
  unit: string;
  up: "z";
  sizeBytes: number;
  zipEntryCount?: number;
  objects: ObjectRecord[];
  buildItems: BuildItemRecord[];
  volumeCount?: number;
  materials: MaterialRecord[];
  metadataEntries: MetadataEntry[];
  totalVertices: number;
  totalTriangles: number;
  bounds: Bounds3D | null;
}

function roundNum(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(4)) : 0;
}

function makeBounds(min: [number, number, number], max: [number, number, number]): Bounds3D | null {
  if (![...min, ...max].every(Number.isFinite)) return null;
  return {
    min: [roundNum(min[0]), roundNum(min[1]), roundNum(min[2])],
    max: [roundNum(max[0]), roundNum(max[1]), roundNum(max[2])],
    size: [roundNum(max[0] - min[0]), roundNum(max[1] - min[1]), roundNum(max[2] - min[2])],
  };
}

function parse3mfTransform(value: string | null): Matrix4 {
  if (!value) return new Matrix4();
  const n = value.trim().split(/\s+/).map(number);
  if (n.length !== 12) throw new Error("Invalid 3MF transform");
  return new Matrix4().set(
    n[0]!, n[3]!, n[6]!, n[9]!,
    n[1]!, n[4]!, n[7]!, n[10]!,
    n[2]!, n[5]!, n[8]!, n[11]!,
    0, 0, 0, 1,
  );
}

function expandBounds(
  positions: readonly number[],
  matrix: Matrix4 | null,
  min: [number, number, number],
  max: [number, number, number],
) {
  const v = new Vector3();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!);
    if (matrix) v.applyMatrix4(matrix);
    if (v.x < min[0]) min[0] = v.x;
    if (v.y < min[1]) min[1] = v.y;
    if (v.z < min[2]) min[2] = v.z;
    if (v.x > max[0]) max[0] = v.x;
    if (v.y > max[1]) max[1] = v.y;
    if (v.z > max[2]) max[2] = v.z;
  }
}

function parse3mfModel(source: string, sizeBytes: number, zipEntryCount: number): Print3dAnalysis {
  const xml = parseXml(source);
  if (xml.localName !== "model") throw new Error("Invalid 3MF model");
  if (xml.getAttribute("requiredextensions")) throw new Error("Unsupported required 3MF extension");
  const unit = xml.getAttribute("unit") || "millimeter";
  if (!VALID_3MF_UNITS.has(unit)) throw new Error("Invalid 3MF unit");

  const metadataEntries: MetadataEntry[] = children(xml, "metadata")
    .map((el) => ({
      key: el.getAttribute("name")?.trim() || "",
      value: (el.textContent ?? "").trim(),
    }))
    .filter((m) => m.key.length > 0 || m.value.length > 0);

  const resources = child(xml, "resources");

  const materials: MaterialRecord[] = [];
  for (const group of children(resources, "basematerials")) {
    const groupId = group.getAttribute("id") ?? "";
    children(group, "base").forEach((base, idx) => {
      materials.push({
        id: groupId ? `${groupId}:${idx}` : String(idx),
        name: base.getAttribute("name")?.trim() || `Base ${idx + 1}`,
        color: base.getAttribute("displaycolor")?.trim() || undefined,
      });
    });
  }

  interface ParsedObject {
    record: ObjectRecord;
    positions: number[];
    components: Array<{ objectId: string; matrix: Matrix4 }>;
  }

  const objectMap = new Map<string, ParsedObject>();
  const objectList: ObjectRecord[] = [];
  let parsedVertices = 0;
  let parsedIndices = 0;

  for (const objEl of children(resources, "object")) {
    const id = objEl.getAttribute("id");
    if (!id || objectMap.has(id)) throw new Error("Invalid 3MF object ID");
    if (objectMap.size >= 4096) throw new RangeError("3MF object limit exceeded");

    const name = objEl.getAttribute("name")?.trim() || undefined;
    const type = objEl.getAttribute("type")?.trim() || "model";
    const meshEl = children(objEl, "mesh")[0];
    let positions: number[] = [];
    let triangleCount = 0;
    const components: Array<{ objectId: string; matrix: Matrix4 }> = [];

    if (meshEl) {
      positions = children(child(meshEl, "vertices"), "vertex").flatMap((vertex) =>
        ["x", "y", "z"].map((axis) => number(vertex.getAttribute(axis))),
      );
      const vertexCount = positions.length / 3;
      const triEls = children(child(meshEl, "triangles"), "triangle");
      for (const tri of triEls) {
        for (const key of ["v1", "v2", "v3"] as const) {
          const idx = number(tri.getAttribute(key));
          if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) throw new Error("Invalid 3MF triangle index");
        }
      }
      triangleCount = triEls.length;
      parsedVertices += vertexCount;
      parsedIndices += triangleCount * 3;
      if (parsedVertices > 2_000_000 || parsedIndices > 6_000_000) {
        throw new RangeError("3MF total geometry budget exceeded");
      }
    } else {
      const compsEl = children(objEl, "components")[0];
      if (compsEl) {
        for (const comp of children(compsEl, "component")) {
          components.push({
            objectId: comp.getAttribute("objectid") || "",
            matrix: parse3mfTransform(comp.getAttribute("transform")),
          });
        }
      }
    }

    const record: ObjectRecord = {
      id,
      name,
      type,
      vertices: positions.length / 3,
      triangles: triangleCount,
      components: components.length,
      volumes: 0,
    };
    objectMap.set(id, { record, positions, components });
    objectList.push(record);
  }

  const buildEl = child(xml, "build");
  const buildItems: BuildItemRecord[] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let totalVertices = 0;
  let totalTriangles = 0;
  let instances = 0;

  const walkObject = (id: string, active: Set<string>, parentMatrix: Matrix4) => {
    if (active.has(id)) throw new Error("Cyclic 3MF component reference");
    if (++instances > 4096 || active.size > 32) throw new RangeError("3MF instance budget exceeded");
    const parsed = objectMap.get(id);
    if (!parsed) throw new Error(`Missing 3MF object "${id}"`);

    if (parsed.positions.length > 0) {
      totalVertices += parsed.record.vertices;
      totalTriangles += parsed.record.triangles;
      expandBounds(parsed.positions, parentMatrix, min, max);
      return;
    }

    const nextActive = new Set(active);
    nextActive.add(id);
    for (const comp of parsed.components) {
      walkObject(comp.objectId, nextActive, parentMatrix.clone().multiply(comp.matrix));
    }
  };

  for (const item of children(buildEl, "item")) {
    const objectId = item.getAttribute("objectid") || "";
    const partNumber = item.getAttribute("partnumber")?.trim() || undefined;
    const transformStr = item.getAttribute("transform")?.trim() || undefined;
    buildItems.push({ objectId, partNumber, transform: transformStr });
    walkObject(objectId, new Set(), parse3mfTransform(item.getAttribute("transform")));
  }

  return {
    format: "3mf",
    unit,
    up: "z",
    sizeBytes,
    zipEntryCount,
    objects: objectList,
    buildItems,
    materials,
    metadataEntries,
    totalVertices,
    totalTriangles,
    bounds: totalVertices > 0 ? makeBounds(min, max) : null,
  };
}

export async function analyze3mf(context: ExtractContext): Promise<Print3dAnalysis> {
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
  const zip = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    let total = 0;
    const entries: FileEntry[] = [];
    for await (const entry of zip.getEntriesGenerator()) {
      if (context.signal.aborted) throw abortError();
      if (entry.directory) continue;
      total += entry.uncompressedSize;
      if (
        entries.length >= 2048 ||
        total > 64 * 1024 * 1024 ||
        entry.uncompressedSize > 32 * 1024 * 1024 ||
        entry.uncompressedSize > Math.max(1024, entry.compressedSize) * 200
      ) {
        throw new RangeError("3MF archive exceeds safety limits");
      }
      if (entry.encrypted || /(^\/|\\|(^|\/)\.\.($|\/))/.test(entry.filename)) {
        throw new Error("Unsafe 3MF ZIP entry");
      }
      entries.push(entry);
    }

    const readText = async (entry: FileEntry) => {
      if (!entry.getData) throw new Error("Not a file");
      let readBytes = 0;
      let text = "";
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const output = new WritableStream<Uint8Array>({
        write(chunk) {
          readBytes += chunk.length;
          if (readBytes > entry.uncompressedSize || readBytes > 32 * 1024 * 1024) {
            throw new RangeError("3MF entry exceeds size limit");
          }
          text += decoder.decode(chunk, { stream: true });
        },
      });
      await entry.getData(output, { signal: context.signal, checkSignature: true });
      text += decoder.decode();
      return text;
    };

    const relsEntry = entries.find((e) => e.filename === "_rels/.rels");
    if (!relsEntry?.getData) throw new Error("Missing 3MF package relationships");
    const rels = parseXml(await readText(relsEntry));
    const rel = children(rels, "Relationship").find((e) => e.getAttribute("Type")?.endsWith("/3dmodel"));
    if (!rel || rel.getAttribute("TargetMode") === "External") throw new Error("Invalid 3MF model relationship");
    const target = rel.getAttribute("Target")?.replace(/^\//, "");
    const modelEntry = entries.find((e) => e.filename === target);
    if (!modelEntry?.getData) throw new Error("Missing 3MF model entry");

    return parse3mfModel(await readText(modelEntry), context.source.size, entries.length);
  } finally {
    await zip.close();
  }
}

function readAmfColor(element: Element): string | undefined {
  const colorEl = children(element, "color")[0];
  if (!colorEl) return undefined;
  const channels = ["r", "g", "b"].map((ch) => number(child(colorEl, ch).textContent));
  if (channels.some((n) => n < 0 || n > 1)) throw new Error("Invalid AMF color");
  return `#${new Color(channels[0]!, channels[1]!, channels[2]!).getHexString()}`;
}

function readAmfNameMetadata(element: Element): string | undefined {
  const metas = children(element, "metadata");
  const nameMeta = metas.find((m) => m.getAttribute("type")?.toLowerCase() === "name") ?? metas[0];
  const text = nameMeta?.textContent?.trim();
  return text && text.length > 0 ? text : undefined;
}

export async function analyzeAmf(context: ExtractContext): Promise<Print3dAnalysis> {
  const bytes = await context.source.read(0, context.source.size, context.signal);
  if (context.signal.aborted) throw abortError();
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const xml = parseXml(source);
  if (xml.localName !== "amf") throw new Error("Invalid AMF root element");
  if (children(xml, "constellation").length > 0) throw new Error("AMF constellations are not supported");
  const unit = xml.getAttribute("unit") || "millimeter";
  if (!VALID_AMF_UNITS.has(unit)) throw new Error("Invalid AMF unit");

  const metadataEntries: MetadataEntry[] = children(xml, "metadata")
    .map((el) => ({
      key: el.getAttribute("type")?.trim() || "",
      value: (el.textContent ?? "").trim(),
    }))
    .filter((m) => m.key.length > 0 || m.value.length > 0);

  const materials: MaterialRecord[] = children(xml, "material").map((mat, idx) => ({
    id: mat.getAttribute("id")?.trim() || String(idx + 1),
    name: readAmfNameMetadata(mat) || `Material ${mat.getAttribute("id") || idx + 1}`,
    color: readAmfColor(mat),
  }));

  const objects: ObjectRecord[] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let totalVertices = 0;
  let totalTriangles = 0;
  let totalVolumes = 0;

  for (const objEl of children(xml, "object")) {
    if (objects.length >= 4096) throw new RangeError("AMF object limit exceeded");
    const id = objEl.getAttribute("id")?.trim() || String(objects.length + 1);
    const name = readAmfNameMetadata(objEl);
    const meshEl = child(objEl, "mesh");
    const positions = children(child(meshEl, "vertices"), "vertex").flatMap((vertex) => {
      const coords = child(vertex, "coordinates");
      return ["x", "y", "z"].map((axis) => number(child(coords, axis).textContent));
    });
    const vertexCount = positions.length / 3;
    let objTriangles = 0;
    const volumes = children(meshEl, "volume");

    for (const volume of volumes) {
      totalVolumes += 1;
      const triEls = children(volume, "triangle");
      for (const tri of triEls) {
        for (const key of ["v1", "v2", "v3"] as const) {
          const idx = number(child(tri, key).textContent);
          if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) throw new Error("Invalid AMF triangle index");
        }
      }
      objTriangles += triEls.length;
      if (
        totalVolumes > 4096 ||
        totalVertices + vertexCount > 2_000_000 ||
        (totalTriangles + objTriangles) * 3 > 6_000_000
      ) {
        throw new RangeError("AMF total geometry budget exceeded");
      }
    }

    totalVertices += vertexCount;
    totalTriangles += objTriangles;
    expandBounds(positions, null, min, max);

    objects.push({ id, name, vertices: vertexCount, triangles: objTriangles, components: 0, volumes: volumes.length });
  }

  return {
    format: "amf",
    unit,
    up: "z",
    sizeBytes: context.source.size,
    objects,
    buildItems: [],
    volumeCount: totalVolumes,
    materials,
    metadataEntries,
    totalVertices,
    totalTriangles,
    bounds: totalVertices > 0 ? makeBounds(min, max) : null,
  };
}
