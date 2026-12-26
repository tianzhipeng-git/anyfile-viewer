import type { OdfEmbeddedFile } from "./odf-package";
import type { OdfTextStyle } from "./odf-styles";

export interface OdfMetadata {
  readonly title?: string;
  readonly subject?: string;
  readonly description?: string;
  readonly creator?: string;
  readonly initialCreator?: string;
  readonly created?: string;
  readonly modified?: string;
  readonly generator?: string;
  readonly language?: string;
  readonly keywords: readonly string[];
}

export type OdfInlineRun =
  | { readonly kind: "text"; readonly text: string; readonly style?: OdfTextStyle }
  | { readonly kind: "link"; readonly text: string; readonly href: string; readonly style?: OdfTextStyle }
  | { readonly kind: "break" }
  | { readonly kind: "noteRef"; readonly noteClass: "footnote" | "endnote"; readonly id: string; readonly citation: string }
  | { readonly kind: "commentRef"; readonly index: number }
  | { readonly kind: "image"; readonly path: string; readonly alt: string };

export interface OdfListItem {
  readonly blocks: readonly OdfBlock[];
}

export interface OdfTableCell {
  readonly text: string;
  readonly runs: readonly OdfInlineRun[];
  readonly colSpan: number;
  readonly rowSpan: number;
}

export interface OdfTableRow {
  readonly header: boolean;
  readonly cells: readonly OdfTableCell[];
}

export type OdfBlock =
  | { readonly kind: "heading"; readonly level: number; readonly runs: readonly OdfInlineRun[]; readonly plainText: string }
  | { readonly kind: "paragraph"; readonly runs: readonly OdfInlineRun[]; readonly plainText: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly OdfListItem[] }
  | { readonly kind: "table"; readonly name?: string; readonly rows: readonly OdfTableRow[] }
  | { readonly kind: "image"; readonly path: string; readonly alt: string };

export interface OdfNote {
  readonly id: string;
  readonly citation: string;
  readonly text: string;
}

export interface OdfComment {
  readonly index: number;
  readonly author: string;
  readonly date?: string;
  readonly text: string;
}

export interface OdfSlide {
  readonly index: number;
  readonly name?: string;
  readonly title: string;
  readonly hidden: boolean;
  readonly blocks: readonly OdfBlock[];
  readonly notes: readonly string[];
  readonly comments: readonly OdfComment[];
  readonly tableCount: number;
}

export interface OdfTextDocument {
  readonly kind: "odt";
  readonly meta: OdfMetadata;
  readonly pageSize: string | null;
  readonly blocks: readonly OdfBlock[];
  readonly footnotes: readonly OdfNote[];
  readonly endnotes: readonly OdfNote[];
  readonly comments: readonly OdfComment[];
  readonly headersFooters: readonly string[];
  readonly thumbnailPath?: string;
  readonly imagePaths: readonly string[];
  readonly embeddedFiles: readonly OdfEmbeddedFile[];
  readonly paragraphCount: number;
  readonly tableCount: number;
}

export interface OdfPresentationDocument {
  readonly kind: "odp";
  readonly meta: OdfMetadata;
  readonly pageSize: string | null;
  readonly slides: readonly OdfSlide[];
  readonly thumbnailPath?: string;
  readonly imagePaths: readonly string[];
  readonly embeddedFiles: readonly OdfEmbeddedFile[];
}

export type OdfDocument = OdfTextDocument | OdfPresentationDocument;
