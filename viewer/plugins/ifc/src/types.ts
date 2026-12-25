export interface IfcGeometryData {
  id: number;
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface IfcPart {
  geometry: number;
  transform: number[];
  color: number[];
}

export interface IfcElement {
  id: number;
  name: string;
  type: string;
  parts: IfcPart[];
}

export interface IfcPropertyItem {
  readonly name: string;
  readonly value: string;
  readonly valueType?: string;
}

export interface IfcPropertySetData {
  readonly id: number;
  readonly name: string;
  readonly kind: "pset" | "quantity";
  readonly properties: readonly IfcPropertyItem[];
}

export interface IfcSpatialNode {
  readonly id: number;
  readonly type: string;
  readonly name: string;
  readonly longName?: string;
  readonly globalId?: string;
  readonly elevation?: number;
  readonly children: readonly IfcSpatialNode[];
  readonly elementIds: readonly number[];
}

export interface IfcBimElementInfo {
  readonly id: number;
  readonly type: string;
  readonly name: string;
  readonly globalId?: string;
  readonly spatialParentId?: number;
  readonly psetIds: readonly number[];
}

export interface IfcBimData {
  readonly spatialRoots: readonly IfcSpatialNode[];
  readonly propertySets: Readonly<Record<number, IfcPropertySetData>>;
  readonly elements: Readonly<Record<number, IfcBimElementInfo>>;
  readonly propertySetCount: number;
  readonly spatialNodeCount: number;
  readonly storeyCount: number;
  readonly truncated: boolean;
}

export interface IfcData {
  geometries: IfcGeometryData[];
  elements: IfcElement[];
  schema: string;
  bim?: IfcBimData;
}

export type IfcWorkerRequest = { type: "init"; runtimeUrl: string } | { type: "open"; bytes: ArrayBuffer };

export type IfcWorkerResponse =
  | { type: "ready" }
  | { type: "opened"; result: IfcData }
  | { type: "error"; code: "unsupported-environment" | "resource-limit" | "invalid-file" };
