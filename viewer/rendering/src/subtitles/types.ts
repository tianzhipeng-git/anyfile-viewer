export type SubtitleFileFormat = "srt" | "vtt" | "ass" | "ssa" | "sbv" | "sub" | "lrc" | "ttml";

export interface SubtitleCue {
  readonly index: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
  readonly speaker?: string;
  readonly style?: string;
}

export interface SubtitleDocument {
  readonly format: SubtitleFileFormat;
  readonly formatLabel: string;
  readonly title?: string;
  readonly metadata: ReadonlyArray<readonly [string, string]>;
  readonly cues: readonly SubtitleCue[];
  readonly durationSeconds: number;
  readonly truncated: boolean;
}

export interface SubtitleDetection {
  readonly format: SubtitleFileFormat;
  readonly reason: string;
}

export const MAX_SUBTITLE_BYTES = 32 * 1024 * 1024;
export const MAX_SUBTITLE_CUES = 100_000;
export const SUBTITLE_PROBE_BYTES = 64 * 1024;

export const SUBTITLE_EXTENSIONS: readonly string[] = [
  ".srt",
  ".vtt",
  ".ass",
  ".ssa",
  ".sbv",
  ".sub",
  ".lrc",
  ".ttml",
  ".dfxp",
];

export const SUBTITLE_FORMAT_LABELS: Readonly<Record<SubtitleFileFormat, string>> = {
  srt: "SubRip (SRT)",
  vtt: "WebVTT",
  ass: "Advanced SubStation Alpha (ASS)",
  ssa: "SubStation Alpha (SSA)",
  sbv: "YouTube SubViewer (SBV)",
  sub: "MicroDVD / SubViewer (SUB)",
  lrc: "Synchronized Lyrics (LRC)",
  ttml: "Timed Text Markup Language (TTML)",
};
