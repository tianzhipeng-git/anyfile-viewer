import { DatabaseSync } from "node:sqlite";

export interface PxdLayerNode {
  readonly name: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly blendMode?: string;
  readonly width?: number;
  readonly height?: number;
  readonly kind: "layer" | "group";
  readonly children?: readonly PxdLayerNode[];
}

export interface PxdDocumentMetadata {
  readonly width?: number;
  readonly height?: number;
  readonly resolutionDpi?: number;
  readonly appVersion?: string;
  readonly layers: readonly PxdLayerNode[];
}

const PT4_MAGIC = [0x34, 0x2d, 0x74, 0x50] as const; // "4-tP"
const utf8 = new TextDecoder("utf-8");

const BLEND_MODES: Readonly<Record<string, string>> = {
  norm: "normal",
  mul: "multiply",
  scrn: "screen",
  over: "overlay",
  dark: "darken",
  lite: "lighten",
  div: "color-dodge",
  idiv: "color-burn",
  hLit: "hard-light",
  sLit: "soft-light",
  diff: "difference",
  smud: "exclusion",
  hue: "hue",
  sat: "saturation",
  colr: "color",
  lum: "luminosity",
  pass: "pass-through",
};

function asBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return undefined;
}

function readPt4Record(bytes: Uint8Array, offset = 0): { tag: string; payload: Uint8Array; next: number } | undefined {
  if (offset + 12 > bytes.byteLength) return undefined;
  for (let i = 0; i < 4; i += 1) {
    if (bytes[offset + i] !== PT4_MAGIC[i]) return undefined;
  }
  const tag = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 12);
  const length = view.getUint32(8, true);
  if (offset + 12 + length > bytes.byteLength) return undefined;
  return { tag, payload: bytes.subarray(offset + 12, offset + 12 + length), next: offset + 12 + length };
}

function decodePt4String(bytes: Uint8Array): string | undefined {
  const rec = readPt4Record(bytes);
  if (!rec || rec.tag !== "nrtS" || rec.payload.byteLength < 4) return undefined;
  const view = new DataView(rec.payload.buffer, rec.payload.byteOffset, rec.payload.byteLength);
  const strLen = view.getUint32(0, true);
  if (4 + strLen > rec.payload.byteLength) return undefined;
  return utf8.decode(rec.payload.subarray(4, 4 + strLen));
}

function decodeDocSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const rec = readPt4Record(bytes);
  if (!rec || rec.tag !== "zSDB" || rec.payload.byteLength < 16) return undefined;
  const view = new DataView(rec.payload.buffer, rec.payload.byteOffset, 16);
  const width = Number(view.getBigUint64(0, true));
  const height = Number(view.getBigUint64(8, true));
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    ? { width, height }
    : undefined;
}

function decodeVersion(bytes: Uint8Array): string | undefined {
  const rec = readPt4Record(bytes);
  if (!rec || rec.tag !== "rVcD") return undefined;
  const parts: string[] = [];
  for (let i = 0; i + 12 <= rec.payload.byteLength; i += 1) {
    const inner = readPt4Record(rec.payload, i);
    if (!inner || inner.tag !== "nrtS") continue;
    const text = decodePt4String(rec.payload.subarray(i, inner.next));
    if (text) parts.push(text);
    i = inner.next - 1;
  }
  if (parts.length >= 2) return `${parts[0]} ${parts[1]}`;
  return parts[0];
}

function decodeResolutionDpi(bytes: Uint8Array): number | undefined {
  try {
    const parsed = JSON.parse(utf8.decode(bytes)) as {
      versionSpecificInfo?: { resolution?: { versionSpecifiContainer?: { value?: unknown } } };
    };
    const dpi = parsed?.versionSpecificInfo?.resolution?.versionSpecifiContainer?.value;
    return typeof dpi === "number" && Number.isFinite(dpi) && dpi > 0 ? dpi : undefined;
  } catch {
    return undefined;
  }
}

function decodeLayerSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const rec = readPt4Record(bytes);
  if (!rec || rec.tag !== "zSTP" || rec.payload.byteLength < 16) return undefined;
  const view = new DataView(rec.payload.buffer, rec.payload.byteOffset, 16);
  const width = view.getFloat64(0, false);
  const height = view.getFloat64(8, false);
  return Number.isFinite(width) && Number.isFinite(height) ? { width: Math.round(width), height: Math.round(height) } : undefined;
}

function decodeLayerOpacity(opctNrm?: Uint8Array, opacity?: Uint8Array): number {
  if (opctNrm) {
    const rec = readPt4Record(opctNrm);
    if (rec?.tag === "pODL" && rec.payload.byteLength >= 8) {
      const value = new DataView(rec.payload.buffer, rec.payload.byteOffset, 8).getFloat64(0, false);
      if (Number.isFinite(value)) return Math.min(1, Math.max(0, value));
    }
  }
  if (opacity) {
    const rec = readPt4Record(opacity);
    if (rec?.tag === "cpOL" && rec.payload.byteLength >= 2) {
      const pct = new DataView(rec.payload.buffer, rec.payload.byteOffset, 2).getUint16(0, true);
      return Math.min(1, Math.max(0, pct / 100));
    }
  }
  return 1;
}

function decodeLayerVisible(flags?: Uint8Array): boolean {
  if (!flags) return true;
  const rec = readPt4Record(flags);
  if (!rec || rec.tag !== "46IU" || rec.payload.byteLength < 8) return true;
  const value = new DataView(rec.payload.buffer, rec.payload.byteOffset, 8).getBigUint64(0, true);
  return (value & 1n) === 1n;
}

function decodeBlendMode(bytes?: Uint8Array): string | undefined {
  if (!bytes) return undefined;
  const rec = readPt4Record(bytes);
  if (!rec || rec.tag !== "dnlB" || rec.payload.byteLength < 4) return undefined;
  const reversed = String.fromCharCode(rec.payload[3]!, rec.payload[2]!, rec.payload[1]!, rec.payload[0]!).trim();
  return BLEND_MODES[reversed] ?? (reversed || undefined);
}

export function countPxdLayers(nodes: readonly PxdLayerNode[]): { total: number; visible: number } {
  let total = 0;
  let visible = 0;
  for (const node of nodes) {
    total += 1;
    if (node.visible) visible += 1;
    if (node.children) {
      const nested = countPxdLayers(node.children);
      total += nested.total;
      visible += nested.visible;
    }
  }
  return { total, visible };
}

/** Parses Pixelmator Pro `metadata.info` SQLite bytes in memory; returns empty layers for minimal stubs. */
export function parsePxdMetadata(sqliteBytes: Uint8Array): PxdDocumentMetadata {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(":memory:", { allowExtension: false });
    db.deserialize(sqliteBytes);
    db.exec("PRAGMA query_only = ON");

    const tableRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    const tables = new Set(tableRows.map((row) => String(row.name)));

    let width: number | undefined;
    let height: number | undefined;
    let resolutionDpi: number | undefined;
    let appVersion: string | undefined;

    if (tables.has("document_info")) {
      const infoRows = db
        .prepare("SELECT key, value FROM document_info WHERE key IN ('size', 'version', 'metadata-data')")
        .all() as { key: string; value: unknown }[];
      for (const row of infoRows) {
        const bytes = asBytes(row.value);
        if (!bytes) continue;
        if (row.key === "size") {
          const size = decodeDocSize(bytes);
          if (size) ({ width, height } = size);
        } else if (row.key === "version") {
          appVersion = decodeVersion(bytes);
        } else if (row.key === "metadata-data") {
          resolutionDpi = decodeResolutionDpi(bytes);
        }
      }
    }

    const layers: PxdLayerNode[] = [];
    if (tables.has("document_layers")) {
      const layerRows = db
        .prepare("SELECT id, identifier, parent_identifier, index_at_parent, type FROM document_layers ORDER BY index_at_parent ASC, id ASC")
        .all() as { id: number; identifier: string; parent_identifier: string | null; index_at_parent: number; type: number }[];

      const propsByLayer = new Map<number, Map<string, Uint8Array>>();
      if (tables.has("layer_info")) {
        const propRows = db
          .prepare("SELECT layer_id, key, value FROM layer_info WHERE key IN ('name', 'flags', 'opacity', 'opct-nrm', 'blendMode', 'size')")
          .all() as { layer_id: number; key: string; value: unknown }[];
        for (const row of propRows) {
          const bytes = asBytes(row.value);
          if (!bytes) continue;
          let map = propsByLayer.get(row.layer_id);
          if (!map) {
            map = new Map<string, Uint8Array>();
            propsByLayer.set(row.layer_id, map);
          }
          map.set(row.key, bytes);
        }
      }

      const byParent = new Map<string | null, typeof layerRows>();
      for (const row of layerRows) {
        const key = row.parent_identifier ?? null;
        const list = byParent.get(key) ?? [];
        list.push(row);
        byParent.set(key, list);
      }

      const build = (parentId: string | null, depth: number): PxdLayerNode[] => {
        if (depth > 64) return [];
        const rows = byParent.get(parentId) ?? [];
        return rows.map((row) => {
          const props = propsByLayer.get(row.id);
          const nameBytes = props?.get("name");
          const name = (nameBytes ? decodePt4String(nameBytes) : undefined)?.trim() || `Layer ${row.id}`;
          const sizeBytes = props?.get("size");
          const dims = sizeBytes ? decodeLayerSize(sizeBytes) : undefined;
          const children = build(row.identifier, depth + 1);
          const isGroup = children.length > 0 || row.type === 4;
          return {
            name,
            visible: decodeLayerVisible(props?.get("flags")),
            opacity: decodeLayerOpacity(props?.get("opct-nrm"), props?.get("opacity")),
            blendMode: decodeBlendMode(props?.get("blendMode")),
            ...(dims ? { width: dims.width, height: dims.height } : {}),
            kind: isGroup ? "group" : "layer",
            ...(children.length > 0 ? { children } : {}),
          };
        });
      };

      layers.push(...build(null, 0));
    }

    return { width, height, resolutionDpi, appVersion, layers };
  } catch {
    return { layers: [] };
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
}
