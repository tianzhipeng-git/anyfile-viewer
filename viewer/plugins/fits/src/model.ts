import type { FitsCard } from "./cards";

export type HduKind = "primary" | "image" | "bintable" | "table" | "unknown";

export interface FitsHduSummary {
  readonly index: number;
  readonly kind: HduKind;
  /** XTENSION value (or "PRIMARY"), as written in the header. */
  readonly extension: string;
  readonly extname?: string;
  readonly extver?: number;
  /** Byte offset of the 2880-byte header block. */
  readonly headerOffset: number;
  /** Byte offset of the data unit that follows the header. */
  readonly dataOffset: number;
  readonly headerBytes: number;
  readonly dataBytes: number;
  readonly cards: number;
  readonly bitpix: number;
  /** NAXISn values, without NAXIS itself. */
  readonly axes: readonly number[];
  /** True when NAXIS is 0 (no data unit). */
  readonly empty: boolean;
  /** One-line description for lists: "Image 1024×1024" / "BINTABLE 20 rows × 5 columns". */
  readonly label: string;
}

export interface FitsImageInfo {
  readonly width: number;
  readonly height: number;
  readonly bitpix: number;
  readonly pixelCount: number;
  readonly bscale: number;
  readonly bzero: number;
  /** True when only the leading `width × height` part of the data is shown (data pixel budget exceeded). */
  readonly truncated: boolean;
  /** True for a 1-D or 3-D image: the preview shows the first plane as rows. */
  readonly sliceNote?: string;
  readonly wcs?: FitsWcs;
}

export interface FitsWcs {
  readonly ctype1?: string;
  readonly ctype2?: string;
  readonly crpix1?: number;
  readonly crpix2?: number;
  readonly crval1?: number;
  readonly crval2?: number;
  readonly cdelt1?: number;
  readonly cdelt2?: number;
  readonly cunit1?: string;
  readonly cunit2?: string;
  readonly radesys?: string;
  readonly equinox?: number;
  readonly cdMatrix: boolean;
}

export interface FitsTableColumn {
  readonly index: number;
  readonly name: string;
  readonly tform: string;
  readonly tunit?: string;
}

export interface FitsTableInfo {
  readonly rowBytes: number;
  readonly rowCount: number;
  readonly columns: readonly FitsTableColumn[];
}

export interface FitsHdu {
  readonly summary: FitsHduSummary;
  readonly header: FitsHeader;
  image?: FitsImageInfo;
  table?: FitsTableInfo;
}

export interface FitsHeader {
  /** Every parsed card in file order. */
  readonly cards: readonly FitsCard[];
  /** Keyword → first-card lookup (trimmed keyword, upper-cased for matches). */
  readonly map: ReadonlyMap<string, FitsCard>;
}

export interface FitsDocument {
  readonly fileSize: number;
  readonly hdus: readonly FitsHdu[];
  readonly notices: readonly string[];
}

/** A decoded display-ready image: RGBA8 pixels plus the computed value stats. */
export interface FitsRenderedImage {
  readonly width: number;
  readonly height: number;
  /** RGBA8, row-major, top-left first. */
  readonly data: Uint8ClampedArray;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly bitpix: number;
  readonly truncated: boolean;
}
