import { ViewerError } from "@anyfile/viewer-protocol";

export class EncryptedBiArchiveError extends ViewerError {
  constructor(message: string) {
    super("invalid-file", message);
    this.name = "EncryptedBiArchiveError";
  }
}

export type BiFormat = "pbix" | "pbit" | "twb" | "twbx";
export type BiPlatform = "Power BI" | "Tableau";

export type BiCalculationKind =
  | "measure"
  | "calculated-column"
  | "calculated-table"
  | "calculated-field"
  | "parameter"
  | "power-query";

export interface BiDataSource {
  readonly name: string;
  readonly caption: string;
  readonly type: string;
  readonly server: string;
  readonly database: string;
  readonly details: string;
  readonly customSql?: string;
}

export interface BiColumn {
  readonly name: string;
  readonly dataType: string;
  readonly role?: string;
  readonly format?: string;
  readonly expression?: string;
  readonly description?: string;
  readonly isHidden?: boolean;
}

export interface BiPartition {
  readonly name: string;
  readonly mode: string;
  readonly sourceType: string;
  readonly expression: string;
}

export interface BiTable {
  readonly name: string;
  readonly description: string;
  readonly isHidden: boolean;
  readonly mode: string;
  readonly columns: readonly BiColumn[];
  readonly measureCount: number;
  readonly partitions: readonly BiPartition[];
}

export interface BiCalculation {
  readonly name: string;
  readonly table: string;
  readonly kind: BiCalculationKind;
  readonly dataType: string;
  readonly format: string;
  readonly expression: string;
  readonly folder: string;
  readonly description: string;
  readonly isHidden: boolean;
}

export interface BiRelationship {
  readonly fromTable: string;
  readonly fromColumn: string;
  readonly toTable: string;
  readonly toColumn: string;
  readonly cardinality: string;
  readonly crossFilter: string;
  readonly isActive: boolean;
}

export interface BiVisual {
  readonly name: string;
  readonly type: string;
  readonly title: string;
  readonly fields: readonly string[];
  readonly filters: readonly string[];
}

export interface BiPage {
  readonly name: string;
  readonly kind: "page" | "worksheet" | "dashboard" | "story";
  readonly width?: number;
  readonly height?: number;
  readonly isHidden: boolean;
  readonly visuals: readonly BiVisual[];
  readonly filters: readonly string[];
  readonly dataSources: readonly string[];
}

export interface BiRoleRule {
  readonly table: string;
  readonly expression: string;
}

export interface BiRole {
  readonly name: string;
  readonly permission: string;
  readonly rules: readonly BiRoleRule[];
}

export interface BiPackageEntry {
  readonly path: string;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

export interface BiReportDocument {
  readonly format: BiFormat;
  readonly platform: BiPlatform;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly version: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly dataSources: readonly BiDataSource[];
  readonly tables: readonly BiTable[];
  readonly calculations: readonly BiCalculation[];
  readonly relationships: readonly BiRelationship[];
  readonly pages: readonly BiPage[];
  readonly roles: readonly BiRole[];
  readonly packageEntries: readonly BiPackageEntry[];
  readonly hasBinaryDataModel: boolean;
  readonly warnings: readonly string[];
}

export const MAX_BI_ZIP_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB range-read ZIP container
export const MAX_BI_TWB_BYTES = 64 * 1024 * 1024; // 64 MiB standalone XML
export const MAX_BI_ENTRY_BYTES = 32 * 1024 * 1024; // 32 MiB single metadata JSON/XML entry
export const MAX_BI_TOTAL_METADATA_BYTES = 64 * 1024 * 1024; // 64 MiB total metadata decompressed
export const MAX_BI_ZIP_ENTRIES = 10_000;
export const MAX_BI_OPEN_ENTRY_BYTES = 16 * 1024 * 1024;
