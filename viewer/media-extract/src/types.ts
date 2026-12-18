export type MediaTrackKind = "video" | "audio" | "subtitle";

export type SubtitleFormat =
  | "srt"
  | "ass"
  | "ssa"
  | "webvtt"
  | "tx3g"
  | "ttml"
  | "text"
  | "bitmap"
  | "unknown";

export interface MediaTrackInfo {
  readonly index: number;
  readonly trackId?: number;
  readonly kind: MediaTrackKind;
  readonly codec: string;
  readonly codecDetail?: string;
  readonly language?: string;
  readonly name?: string;
  readonly default?: boolean;
  readonly forced?: boolean;
  // Video properties
  readonly width?: number;
  readonly height?: number;
  readonly rotation?: number;
  readonly frameRate?: number;
  // Audio properties
  readonly channels?: number;
  readonly sampleRate?: number;
  readonly bitDepth?: number;
  // Common optional properties
  readonly bitrateBps?: number;
  // Subtitle properties
  readonly subtitleFormat?: SubtitleFormat;
  readonly textExtractable?: boolean;
}

export interface MediaTagEntry {
  readonly key: string;
  readonly value: string;
}

export interface MediaAttachmentInfo {
  readonly name: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly kind?: string;
}

export interface SubtitleCue {
  readonly index: number;
  readonly startSeconds: number;
  readonly endSeconds: number | null;
  readonly text: string;
}

export interface SubtitleExtractionResult {
  readonly cues: readonly SubtitleCue[];
  readonly truncated: boolean;
  readonly note?: string;
}

export interface SubtitleTrackDescriptor {
  /** 1-based subtitle track ordinal used in `subtitle:<n>` targets. */
  readonly subtitleIndex: number;
  readonly trackId?: number;
  readonly codec: string;
  readonly subtitleFormat: SubtitleFormat;
  readonly textExtractable: boolean;
  readonly language?: string;
  readonly name?: string;
  readonly default?: boolean;
  readonly forced?: boolean;
  readCues(signal: AbortSignal): Promise<SubtitleExtractionResult>;
}

export interface MediaExtraction {
  readonly container: string;
  readonly mimeType?: string;
  readonly durationSeconds: number | null;
  readonly bitrateBps: number | null;
  readonly tracks: readonly MediaTrackInfo[];
  readonly tags: readonly MediaTagEntry[];
  readonly attachments: readonly MediaAttachmentInfo[];
  readonly subtitles: readonly SubtitleTrackDescriptor[];
}
