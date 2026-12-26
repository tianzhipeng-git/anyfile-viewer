import {
  extractFirstThreeStepArgs,
  parseStepNumber,
  parseStepRef,
  parseStepRefList,
  parseStepScalarString,
  parseStepTypedValue,
  parseStepTypedValueList,
  splitStepArgs,
  type ParsedStepEntity,
} from "./step-values";
import type { IfcBimData, IfcBimElementInfo, IfcPropertyItem, IfcPropertySetData, IfcSpatialNode } from "./types";

const MAX_SPATIAL_NODES = 10_000;
const MAX_ELEMENT_RECORDS = 50_000;
const MAX_PROPERTY_SETS = 20_000;
const MAX_PROPERTIES = 100_000;
const MAX_RELATIONS = 100_000;
const MAX_TREE_DEPTH = 32;

const SPATIAL_TYPES = new Set([
  "IFCPROJECT",
  "IFCSITE",
  "IFCBUILDING",
  "IFCBUILDINGSTOREY",
  "IFCSPACE",
  "IFCFACILITY",
  "IFCBRIDGE",
  "IFCROAD",
  "IFCRAILWAY",
  "IFCMARINEFACILITY",
  "IFCFACILITYPART",
  "IFCBRIDGEPART",
  "IFCROADPART",
  "IFCRAILWAYPART",
]);

const QUANTITY_TYPES = new Set([
  "IFCQUANTITYLENGTH",
  "IFCQUANTITYAREA",
  "IFCQUANTITYVOLUME",
  "IFCQUANTITYCOUNT",
  "IFCQUANTITYWEIGHT",
  "IFCQUANTITYTIME",
]);

interface RawSpatialMeta {
  readonly id: number;
  readonly type: string;
  readonly name: string;
  readonly longName?: string;
  readonly globalId?: string;
  readonly elevation?: number;
}

interface RawRootRecord {
  readonly id: number;
  readonly type: string;
  readonly name: string;
  readonly globalId?: string;
}

interface RawPsetRecord {
  readonly id: number;
  readonly name: string;
  readonly kind: "pset" | "quantity";
  readonly memberIds: readonly number[];
}

interface RawComplexProperty {
  readonly name: string;
  readonly memberIds: readonly number[];
}

function appendUnique(map: Map<number, number[]>, key: number, values: readonly number[]): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  for (const val of values) {
    if (!list.includes(val)) list.push(val);
  }
}

export class BimCollector {
  private readonly spatialNodes = new Map<number, RawSpatialMeta>();
  private readonly rootRecords = new Map<number, RawRootRecord>();
  private readonly aggregates = new Map<number, number[]>();
  private readonly contained = new Map<number, number[]>();
  private readonly rawPsets = new Map<number, RawPsetRecord>();
  private readonly simpleProperties = new Map<number, IfcPropertyItem>();
  private readonly complexProperties = new Map<number, RawComplexProperty>();
  private readonly objectPsets = new Map<number, number[]>();
  private readonly typePsets = new Map<number, number[]>();
  private readonly objectTypes = new Map<number, number[]>();
  private relationCount = 0;
  private truncated = false;

  visit(entity: ParsedStepEntity): void {
    const { id, type, rawArgs } = entity;

    if (SPATIAL_TYPES.has(type)) {
      this.visitSpatialNode(id, type, rawArgs);
      return;
    }

    if (type === "IFCRELAGGREGATES" || type === "IFCRELNESTS") {
      if (this.relationCount >= MAX_RELATIONS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const parentId = parseStepRef(args[4]);
      const childIds = parseStepRefList(args[5]);
      if (parentId !== null && childIds.length > 0) {
        appendUnique(this.aggregates, parentId, childIds);
        this.relationCount += 1;
      }
      return;
    }

    if (type === "IFCRELCONTAINEDINSPATIALSTRUCTURE") {
      if (this.relationCount >= MAX_RELATIONS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const elementIds = parseStepRefList(args[4]);
      const spatialId = parseStepRef(args[5]);
      if (spatialId !== null && elementIds.length > 0) {
        appendUnique(this.contained, spatialId, elementIds);
        this.relationCount += 1;
      }
      return;
    }

    if (type === "IFCRELDEFINESBYPROPERTIES") {
      if (this.relationCount >= MAX_RELATIONS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const relatedIds = parseStepRefList(args[4]);
      const psetIds = parseStepRefList(args[5]);
      if (relatedIds.length > 0 && psetIds.length > 0) {
        for (const objId of relatedIds) {
          appendUnique(this.objectPsets, objId, psetIds);
        }
        this.relationCount += 1;
      }
      return;
    }

    if (type === "IFCRELDEFINESBYTYPE") {
      if (this.relationCount >= MAX_RELATIONS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const relatedIds = parseStepRefList(args[4]);
      const typeId = parseStepRef(args[5]);
      if (relatedIds.length > 0 && typeId !== null) {
        for (const objId of relatedIds) {
          appendUnique(this.objectTypes, objId, [typeId]);
        }
        this.relationCount += 1;
      }
      return;
    }

    if (type === "IFCPROPERTYSET") {
      if (this.rawPsets.size >= MAX_PROPERTY_SETS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const name = parseStepScalarString(args[2]) || `PropertySet #${id}`;
      const memberIds = parseStepRefList(args[4]);
      this.rawPsets.set(id, { id, name, kind: "pset", memberIds });
      return;
    }

    if (type === "IFCELEMENTQUANTITY") {
      if (this.rawPsets.size >= MAX_PROPERTY_SETS) {
        this.truncated = true;
        return;
      }
      const args = splitStepArgs(rawArgs);
      const name = parseStepScalarString(args[2]) || `QuantitySet #${id}`;
      const memberIds = parseStepRefList(args[5]);
      this.rawPsets.set(id, { id, name, kind: "quantity", memberIds });
      return;
    }

    if (type.startsWith("IFCPROPERTY") || type === "IFCCOMPLEXPROPERTY") {
      this.visitProperty(id, type, rawArgs);
      return;
    }

    if (QUANTITY_TYPES.has(type)) {
      this.visitQuantity(id, type, rawArgs);
      return;
    }

    if (type.startsWith("IFCREL")) return;

    if (type.endsWith("TYPE") || type === "IFCTYPEOBJECT" || type === "IFCTYPEPRODUCT") {
      const args = splitStepArgs(rawArgs);
      const psetIds = parseStepRefList(args[5]);
      if (psetIds.length > 0 && this.typePsets.size < MAX_PROPERTY_SETS) {
        this.typePsets.set(id, psetIds);
      }
      return;
    }

    if (this.rootRecords.size < MAX_ELEMENT_RECORDS) {
      const firstThree = extractFirstThreeStepArgs(rawArgs);
      if (firstThree) {
        const globalId = parseStepScalarString(firstThree[0]);
        if (globalId.length === 22) {
          const name = parseStepScalarString(firstThree[2]) || type;
          this.rootRecords.set(id, { id, type, name, globalId });
        }
      }
    } else if (!this.truncated) {
      const firstThree = extractFirstThreeStepArgs(rawArgs);
      if (firstThree && parseStepScalarString(firstThree[0]).length === 22) {
        this.truncated = true;
      }
    }
  }

  private visitSpatialNode(id: number, type: string, rawArgs: string): void {
    if (this.spatialNodes.size >= MAX_SPATIAL_NODES) {
      this.truncated = true;
      return;
    }
    const args = splitStepArgs(rawArgs);
    const globalId = parseStepScalarString(args[0]) || undefined;
    const name = parseStepScalarString(args[2]) || type;
    const longName = parseStepScalarString(type === "IFCPROJECT" ? args[4] : args[7]) || undefined;
    const elevation = type === "IFCBUILDINGSTOREY" ? (parseStepNumber(args[9]) ?? undefined) : undefined;
    this.spatialNodes.set(id, { id, type, name, longName, globalId, elevation });
    this.rootRecords.set(id, { id, type, name, globalId });
  }

  private visitProperty(id: number, type: string, rawArgs: string): void {
    if (this.simpleProperties.size + this.complexProperties.size >= MAX_PROPERTIES) {
      this.truncated = true;
      return;
    }
    const args = splitStepArgs(rawArgs);
    const name = parseStepScalarString(args[0]);
    if (!name) return;

    if (type === "IFCPROPERTYSINGLEVALUE") {
      const parsed = parseStepTypedValue(args[2]);
      this.simpleProperties.set(id, {
        name,
        value: parsed?.value ?? "",
        ...(parsed?.valueType ? { valueType: parsed.valueType } : {}),
      });
    } else if (type === "IFCPROPERTYENUMERATEDVALUE" || type === "IFCPROPERTYLISTVALUE") {
      const values = parseStepTypedValueList(args[2]);
      this.simpleProperties.set(id, { name, value: values.join(", "), valueType: type });
    } else if (type === "IFCPROPERTYBOUNDEDVALUE") {
      const upper = parseStepTypedValue(args[2])?.value;
      const lower = parseStepTypedValue(args[3])?.value;
      const setPoint = parseStepTypedValue(args[5])?.value;
      const parts: string[] = [];
      if (lower !== undefined || upper !== undefined) parts.push(`[${lower ?? "…"} .. ${upper ?? "…"}]`);
      if (setPoint !== undefined) parts.push(`set=${setPoint}`);
      this.simpleProperties.set(id, { name, value: parts.join(" "), valueType: type });
    } else if (type === "IFCPROPERTYTABLEVALUE") {
      const keys = parseStepTypedValueList(args[2]);
      const vals = parseStepTypedValueList(args[3]);
      const pairs = keys.map((k, idx) => `${k}=${vals[idx] ?? ""}`);
      this.simpleProperties.set(id, { name, value: pairs.join("; "), valueType: type });
    } else if (type === "IFCCOMPLEXPROPERTY") {
      const memberIds = parseStepRefList(args[3]);
      this.complexProperties.set(id, { name, memberIds });
    }
  }

  private visitQuantity(id: number, type: string, rawArgs: string): void {
    if (this.simpleProperties.size + this.complexProperties.size >= MAX_PROPERTIES) {
      this.truncated = true;
      return;
    }
    const args = splitStepArgs(rawArgs);
    const name = parseStepScalarString(args[0]);
    if (!name) return;
    const value = parseStepNumber(args[3]);
    this.simpleProperties.set(id, {
      name,
      value: value === null ? "" : String(value),
      valueType: type,
    });
  }

  private resolvePropertyItems(memberIds: readonly number[], prefix = "", depth = 0): IfcPropertyItem[] {
    if (depth > 4) return [];
    const items: IfcPropertyItem[] = [];
    for (const memberId of memberIds) {
      const simple = this.simpleProperties.get(memberId);
      if (simple) {
        items.push(prefix ? { ...simple, name: `${prefix}.${simple.name}` } : simple);
        continue;
      }
      const complex = this.complexProperties.get(memberId);
      if (complex) {
        const nextPrefix = prefix ? `${prefix}.${complex.name}` : complex.name;
        items.push(...this.resolvePropertyItems(complex.memberIds, nextPrefix, depth + 1));
      }
    }
    return items;
  }

  finalize(): IfcBimData {
    // 1. Resolve property sets and element quantities.
    const propertySets: Record<number, IfcPropertySetData> = {};
    let propertySetCount = 0;
    for (const raw of this.rawPsets.values()) {
      const properties = this.resolvePropertyItems(raw.memberIds);
      propertySets[raw.id] = { id: raw.id, name: raw.name, kind: raw.kind, properties };
      propertySetCount += 1;
    }

    // 2. Merge direct + type-inherited property set assignments.
    const resolvedElementPsets = new Map<number, number[]>();
    for (const [objId, psetIds] of this.objectPsets.entries()) {
      const valid = psetIds.filter((pid) => propertySets[pid] !== undefined);
      if (valid.length > 0) appendUnique(resolvedElementPsets, objId, valid);
    }
    for (const [objId, typeIds] of this.objectTypes.entries()) {
      for (const typeId of typeIds) {
        const inherited = this.typePsets.get(typeId);
        if (!inherited) continue;
        const valid = inherited.filter((pid) => propertySets[pid] !== undefined);
        if (valid.length > 0) appendUnique(resolvedElementPsets, objId, valid);
      }
    }

    // 3. Build spatial hierarchy tree & track spatial parent of contained elements.
    const spatialParentOfNode = new Map<number, number>();
    for (const [parentId, childIds] of this.aggregates.entries()) {
      if (!this.spatialNodes.has(parentId)) continue;
      for (const childId of childIds) {
        if (this.spatialNodes.has(childId) && !spatialParentOfNode.has(childId)) {
          spatialParentOfNode.set(childId, parentId);
        }
      }
    }

    const elementSpatialParent = new Map<number, number>();
    const visitedNodes = new Set<number>();

    const buildNode = (nodeId: number, depth: number): IfcSpatialNode | null => {
      const meta = this.spatialNodes.get(nodeId);
      if (!meta || visitedNodes.has(nodeId) || depth > MAX_TREE_DEPTH) return null;
      visitedNodes.add(nodeId);

      const children: IfcSpatialNode[] = [];
      for (const childId of this.aggregates.get(nodeId) ?? []) {
        if (!this.spatialNodes.has(childId)) continue;
        const child = buildNode(childId, depth + 1);
        if (child) children.push(child);
      }

      const elementIds: number[] = [];
      for (const elemId of this.contained.get(nodeId) ?? []) {
        if (this.spatialNodes.has(elemId)) continue;
        elementIds.push(elemId);
        if (!elementSpatialParent.has(elemId)) elementSpatialParent.set(elemId, nodeId);
      }

      return {
        id: meta.id,
        type: meta.type,
        name: meta.name,
        ...(meta.longName ? { longName: meta.longName } : {}),
        ...(meta.globalId ? { globalId: meta.globalId } : {}),
        ...(meta.elevation !== undefined ? { elevation: meta.elevation } : {}),
        children,
        elementIds,
      };
    };

    const spatialRoots: IfcSpatialNode[] = [];
    // Prefer IFCPROJECT roots first, then any orphan spatial roots.
    const orderedRootIds: number[] = [];
    for (const meta of this.spatialNodes.values()) {
      if (meta.type === "IFCPROJECT" && !spatialParentOfNode.has(meta.id)) orderedRootIds.push(meta.id);
    }
    for (const meta of this.spatialNodes.values()) {
      if (meta.type !== "IFCPROJECT" && !spatialParentOfNode.has(meta.id)) orderedRootIds.push(meta.id);
    }
    for (const rootId of orderedRootIds) {
      const node = buildNode(rootId, 0);
      if (node) spatialRoots.push(node);
    }

    // 4. Collect compact element info records for all spatial nodes, contained elements, and pset owners.
    const relevantIds = new Set<number>();
    for (const id of this.spatialNodes.keys()) relevantIds.add(id);
    for (const id of elementSpatialParent.keys()) relevantIds.add(id);
    for (const id of resolvedElementPsets.keys()) relevantIds.add(id);

    const elements: Record<number, IfcBimElementInfo> = {};
    for (const id of relevantIds) {
      const rec = this.rootRecords.get(id);
      const spatialParentId = elementSpatialParent.get(id) ?? spatialParentOfNode.get(id);
      const psetIds = resolvedElementPsets.get(id) ?? [];
      elements[id] = {
        id,
        type: rec?.type ?? "IFCELEMENT",
        name: rec?.name ?? `#${id}`,
        ...(rec?.globalId ? { globalId: rec.globalId } : {}),
        ...(spatialParentId !== undefined ? { spatialParentId } : {}),
        psetIds,
      };
    }

    let storeyCount = 0;
    for (const meta of this.spatialNodes.values()) {
      if (meta.type === "IFCBUILDINGSTOREY") storeyCount += 1;
    }

    return {
      spatialRoots,
      propertySets,
      elements,
      propertySetCount,
      spatialNodeCount: this.spatialNodes.size,
      storeyCount,
      truncated: this.truncated,
    };
  }
}

/** Builds a breadcrumb path of spatial ancestors (root → leaf) for an entity ID. */
export function getSpatialPath(bim: IfcBimData, entityId: number): string[] {
  const path: string[] = [];
  const seen = new Set<number>();
  let current = bim.elements[entityId]?.spatialParentId;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const parent = bim.elements[current];
    if (!parent) break;
    path.push(parent.name);
    current = parent.spatialParentId;
  }
  return path.reverse();
}
