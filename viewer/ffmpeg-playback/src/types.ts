export interface MediaInfo {
  duration: number; origin: number; video: boolean; audio: boolean;
  width: number; height: number; sampleRate: number; channels: number; videoCodec: string; audioCodec: string;
}
export interface DecodedFrame {
  lens?: 0 | 1;
  kind: "video" | "audio"; data: ArrayBuffer; timestamp: number; duration: number;
  width: number; height: number; sampleRate: number; channels: number; samples: number;
}
export type DecodeEvent = DecodedFrame | { kind: "eof" };
export interface M4aInfo { codec: "alac"; channels: number; sampleRate: number; duration: number }
export interface WaveInfo { codec: "adpcm_ima_wav" | "adpcm_ms"; channels: number; sampleRate: number; duration: number }
