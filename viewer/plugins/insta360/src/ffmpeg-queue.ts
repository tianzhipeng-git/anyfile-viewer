import { ViewerError } from "@anyfile/viewer-protocol";
import type { DecodedFrame } from "@anyfile/ffmpeg-playback/client";

export type FfmpegPanoramaMode = "dual-track" | "sbs";

// A 0.5 s stereo I420 preroll needs about 159 MiB at 30 fps.
const MAX_BYTES = 256 * 1024 * 1024;
/** Bounded timelines kept until presented so buffering can reschedule PCM. */
export class PanoramaFrameQueue {
  readonly tracks: [DecodedFrame[], DecodedFrame[], DecodedFrame[]] = [[], [], []];
  readonly ends = [0, 0, 0];
  readonly #activeSlots: readonly number[];
  readonly #frameBytes: number;
  #bytes = 0;
  #last = [-Infinity, -Infinity, -Infinity];
  constructor(
    readonly duration: number,
    readonly rate: number,
    readonly channels: number,
    readonly mode: FfmpegPanoramaMode = "dual-track",
    readonly width = 1920,
    readonly height = 1920,
    readonly hasAudio = true,
  ) {
    this.#frameBytes = width * height * 1.5;
    this.#activeSlots = mode === "dual-track"
      ? (hasAudio ? [0, 1, 2] : [0, 1])
      : (hasAudio ? [0, 2] : [0]);
  }
  get end() { return Math.min(...this.#activeSlots.map((slot) => this.ends[slot])); }
  get full() { return this.#bytes > MAX_BYTES - this.#frameBytes; }
  get firstFrames() {
    return this.mode === "sbs"
      ? ([this.tracks[0][0]] as const)
      : ([this.tracks[0][0], this.tracks[1][0]] as const);
  }
  push(frame: DecodedFrame) {
    const slot = frame.kind === "audio" ? 2 : frame.lens;
    if (slot === undefined || !this.#activeSlots.includes(slot)) throw new ViewerError("invalid-file", "Missing lens identity.");
    if (!Number.isFinite(frame.timestamp) || !Number.isFinite(frame.duration) || frame.duration <= 0
      || frame.duration > 1 || frame.timestamp < this.#last[slot] - 0.001 || frame.timestamp > this.duration + 0.1) {
      throw new ViewerError("invalid-file", "Invalid panorama timeline.");
    }
    if (frame.kind === "video" ? frame.width !== this.width || frame.height !== this.height || frame.data.byteLength !== this.#frameBytes
      : frame.sampleRate !== this.rate || frame.channels !== this.channels || frame.samples * frame.channels * 4 !== frame.data.byteLength) {
      throw new ViewerError("invalid-file", "Invalid panorama frame.");
    }
    if (this.#bytes + frame.data.byteLength > MAX_BYTES || this.tracks[slot].length >= 128) {
      throw new ViewerError("resource-limit", "Panorama queue exceeded its budget.");
    }
    this.#last[slot] = frame.timestamp;
    this.ends[slot] = frame.timestamp + frame.duration;
    this.tracks[slot].push(frame); this.#bytes += frame.data.byteLength;
  }
  shift(slot: number) {
    const frame = this.tracks[slot].shift();
    if (frame) this.#bytes -= frame.data.byteLength;
    return frame;
  }
}
