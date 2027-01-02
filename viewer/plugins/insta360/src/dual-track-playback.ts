import { ViewerError, abortError } from "@anyfile/viewer-protocol";
import {
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  MP4,
  QTFF,
  type InputAudioTrack,
  type InputVideoTrack,
  type WrappedAudioBuffer,
  type WrappedCanvas,
} from "mediabunny";

import type { PanoramaRenderer } from "./panorama-renderer";
import type { PanoramaProjectionProfile } from "./projection";
import { formatTime, type Insta360UiCopy, type Insta360ViewerElements } from "./ui";
import type { Insta360VideoInspection } from "./video-inspection";

const BLOB_CACHE_BYTES = 16 * 1024 * 1024;
const AUDIO_LOOKAHEAD_SECONDS = 1;
export const DEFAULT_DUAL_TRACK_OPEN_TIMEOUT_MS = 20_000;

interface DualTrackMedia {
  readonly input: Input<BlobSource>;
  readonly videos: readonly [InputVideoTrack, InputVideoTrack];
  readonly audio?: InputAudioTrack;
  readonly start: number;
  readonly audioStart?: number;
  readonly duration: number;
  /** Lens frame edge in pixels. */
  readonly size: number;
}

type MediaIterator = AsyncGenerator<WrappedCanvas | WrappedAudioBuffer, void, unknown>;

async function inspectDualTrackMedia(
  file: File,
  inspection: Insta360VideoInspection,
  signal: AbortSignal,
): Promise<DualTrackMedia> {
  const input = new Input({
    source: new BlobSource(file, { maxCacheSize: BLOB_CACHE_BYTES }),
    formats: [MP4, QTFF],
  });
  const abort = () => input.dispose();
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted) throw abortError();
    const format = await input.canRead() ? await input.getFormat() : undefined;
    if (format !== MP4 && format !== QTFF) {
      throw new ViewerError("invalid-file", "Invalid Insta360 MP4 container.");
    }
    const videos = await input.getVideoTracks();
    const audios = await input.getAudioTracks();
    if (videos.length !== 2) {
      throw new ViewerError("invalid-file", "Expected two video tracks.");
    }
    const dimensions = await Promise.all(videos.flatMap((track) => [track.getCodedWidth(), track.getCodedHeight()]));
    const videoCodecs = await Promise.all(videos.map((track) => track.getCodec()));
    if (dimensions.some((value) => value !== inspection.width)
      || (videoCodecs[0] !== "hevc" && videoCodecs[0] !== "avc") || videoCodecs[1] !== videoCodecs[0]) {
      throw new ViewerError("invalid-file", "Unexpected Insta360 media tracks.");
    }
    if (typeof VideoDecoder === "undefined") {
      throw new ViewerError("unsupported-environment", "WebCodecs is unavailable.");
    }
    const audioCodecs = await Promise.all(audios.map((track) => track.getCodec()));
    const aacIndex = audioCodecs.indexOf("aac");
    const candidateAudio = aacIndex >= 0 ? audios[aacIndex] : audios[0];
    const audio = candidateAudio && typeof AudioDecoder !== "undefined" && typeof AudioContext !== "undefined"
      ? candidateAudio
      : undefined;
    const starts = await Promise.all([videos[0].getFirstTimestamp(), videos[1].getFirstTimestamp()]);
    const rawAudioStart = audio ? await audio.getFirstTimestamp() : undefined;
    const start = Math.max(0, ...starts);
    const tracksForDuration = audio ? [...videos, audio] : [...videos];
    const durations = await Promise.all(tracksForDuration.map((track) => (
      input.getDurationFromMetadata([track], { skipLiveWait: true })
    )));
    const duration = durations.every((value): value is number => value !== null && Number.isFinite(value))
      ? Math.min(...durations)
      : Number.NaN;
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= start) {
      throw new ViewerError("invalid-file", "Invalid Insta360 track timeline.");
    }
    const validAudio = audio && rawAudioStart !== undefined && Number.isFinite(rawAudioStart) && rawAudioStart < duration
      ? { audio, audioStart: rawAudioStart }
      : {};
    signal.removeEventListener("abort", abort);
    return { input, videos: [videos[0], videos[1]], ...validAudio, start, duration, size: inspection.width };
  } catch (error) {
    signal.removeEventListener("abort", abort);
    input.dispose();
    if (signal.aborted) throw abortError();
    throw error;
  }
}

export class DualTrackPlayback {
  onPlayback?: () => void;
  onFailure?: () => void;
  readonly #media: DualTrackMedia;
  readonly #renderer: PanoramaRenderer;
  readonly #projection: PanoramaProjectionProfile;
  readonly #elements: Insta360ViewerElements;
  readonly #copy: Insta360UiCopy;
  readonly #videoSinks: readonly [CanvasSink, CanvasSink];
  #audioSink?: AudioBufferSink;
  #audioContext?: AudioContext;
  #gain?: GainNode;
  readonly #iterators = new Set<MediaIterator>();
  readonly #audioSources = new Set<AudioBufferSourceNode>();
  readonly #listeners: Array<() => void> = [];
  readonly #delays = new Map<number, () => void>();
  #position: number;
  #clockMedia = 0;
  #clockWall = 0;
  #generation = 0;
  #animationFrame: number | undefined;
  #seekRequest = 0;
  #seekQueue: Promise<void> = Promise.resolve();
  #resumeAfterSeek = false;
  #playing = false;
  #disposed = false;
  #failed = false;

  private constructor(
    media: DualTrackMedia,
    projection: PanoramaProjectionProfile,
    renderer: PanoramaRenderer,
    elements: Insta360ViewerElements,
    copy: Insta360UiCopy,
  ) {
    this.#media = media;
    this.#projection = projection;
    this.#renderer = renderer;
    this.#elements = elements;
    this.#copy = copy;
    this.#position = media.start;
    this.#videoSinks = [new CanvasSink(media.videos[0], { poolSize: 2 }), new CanvasSink(media.videos[1], { poolSize: 2 })];
    if (media.audio && typeof AudioContext !== "undefined") {
      this.#audioSink = new AudioBufferSink(media.audio);
      this.#audioContext = new AudioContext({ latencyHint: "playback" });
      this.#gain = this.#audioContext.createGain();
      this.#gain.connect(this.#audioContext.destination);
    }
  }

  static async open(
    file: File,
    inspection: Insta360VideoInspection,
    projection: PanoramaProjectionProfile,
    renderer: PanoramaRenderer,
    elements: Insta360ViewerElements,
    copy: Insta360UiCopy,
    signal: AbortSignal,
    timeoutMs = DEFAULT_DUAL_TRACK_OPEN_TIMEOUT_MS,
  ) {
    if (signal.aborted) throw abortError();
    const openAbort = new AbortController();
    let timedOut = false;
    const onParentAbort = () => openAbort.abort();
    signal.addEventListener("abort", onParentAbort, { once: true });
    const timer = timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => { timedOut = true; openAbort.abort(); }, timeoutMs)
      : undefined;
    let playback: DualTrackPlayback | undefined;
    const aborted = new Promise<never>((_, reject) => {
      openAbort.signal.addEventListener("abort", () => {
        void playback?.dispose();
        reject(abortError());
      }, { once: true });
    });
    // Prevent unhandled rejection when open completes before abort.
    aborted.catch(() => undefined);
    try {
      const media = await Promise.race([inspectDualTrackMedia(file, inspection, openAbort.signal), aborted]);
      playback = new DualTrackPlayback(media, projection, renderer, elements, copy);
      await Promise.race([playback.initialize(inspection, openAbort.signal), aborted]);
      if (signal.aborted) throw abortError();
      playback.listen(signal, "abort", () => { void playback?.dispose(); });
      return playback;
    } catch (error) {
      await playback?.dispose();
      if (signal.aborted) throw abortError();
      if (timedOut) {
        throw new ViewerError("resource-limit", "Timed out opening the dual-track panorama video.", { cause: error });
      }
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      if (error instanceof ViewerError) throw error;
      throw new ViewerError("unsupported-environment", "The browser could not decode the first HEVC frames.", { cause: error });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", onParentAbort);
    }
  }

  private disableAudio() {
    this.#audioSink = undefined;
    this.#gain?.disconnect();
    this.#gain = undefined;
    const context = this.#audioContext;
    this.#audioContext = undefined;
    if (context && context.state !== "closed") {
      void context.close().catch(() => undefined);
    }
  }

  private async initialize(inspection: Insta360VideoInspection, signal: AbortSignal) {
    if (signal.aborted) throw abortError();
    const audioPromise = this.#audioSink && this.#media.audioStart !== undefined
      ? this.#audioSink.getBuffer(Math.max(this.#position, this.#media.audioStart)).catch(() => null)
      : Promise.resolve(null);
    const [frames, audio] = await Promise.all([
      Promise.all(this.#videoSinks.map((sink) => sink.getCanvas(this.#position))),
      audioPromise,
    ]);
    if (signal.aborted || this.#disposed) throw abortError();
    if (!frames[0] || !frames[1]) throw new ViewerError("invalid-file", "The fisheye tracks have no first frame.");
    if (this.#audioSink && !audio) this.disableAudio();
    this.#renderer.setDualFrames(frames[0].canvas, frames[1].canvas, inspection.width, inspection.height, this.#projection);
    const { play, seek, volume, viewport } = this.#elements;
    if (!play || !seek || !volume) throw new ViewerError("open-failed", "Missing playback controls.");
    volume.disabled = !this.#audioSink;
    this.listen(play, "click", () => void this.toggle());
    this.listen(seek, "input", () => { this.previewSeek(Number(seek.value)); });
    this.listen(seek, "change", () => void this.seek(Number(seek.value)).catch(() => this.fail()));
    this.listen(volume, "input", () => { if (this.#gain) this.#gain.gain.value = Number(volume.value); });
    this.listen(viewport, "keydown", (event) => {
      const keyboard = event as KeyboardEvent;
      if (keyboard.key !== " ") return;
      keyboard.preventDefault();
      void this.toggle();
    });
    this.updateControls();
  }

  private listen(target: EventTarget, type: string, listener: EventListener) {
    target.addEventListener(type, listener);
    this.#listeners.push(() => target.removeEventListener(type, listener));
  }

  private async toggle() {
    try {
      if (this.#playing) this.pause();
      else await this.play();
    } catch {
      this.fail();
    }
  }

  private wallTime() {
    return this.#audioContext ? this.#audioContext.currentTime : performance.now() / 1000;
  }

  private async play() {
    if (this.#disposed || this.#failed || this.#playing) return;
    if (this.#position >= this.#media.duration - 0.001) await this.seek(this.#media.start);
    if (this.#audioContext) await this.#audioContext.resume();
    if (this.#disposed) return;
    this.cancelPipelines();
    const generation = this.#generation;
    this.#playing = true;
    this.#clockMedia = this.#position;
    this.#clockWall = this.wallTime();
    this.updateControls();
    void this.runVideo(generation).catch(() => this.fail());
    if (this.#audioSink && this.#audioContext) {
      void this.runAudio(generation).catch(() => this.fail());
    }
    this.updateTimeline();
  }

  private pause() {
    if (!this.#playing) return;
    this.#position = this.currentPosition();
    this.#playing = false;
    this.cancelPipelines();
    this.updateControls();
  }

  private previewSeek(position: number) {
    if (this.#disposed || !Number.isFinite(position)) return undefined;
    this.#seekRequest += 1;
    const resume = this.#playing || this.#resumeAfterSeek;
    this.#resumeAfterSeek = resume;
    if (this.#playing) this.pause();
    this.#position = Math.min(this.#media.duration, Math.max(this.#media.start, position));
    this.updateControls();
    return this.#position;
  }

  private seek(position: number) {
    const target = this.previewSeek(position);
    if (target === undefined) return Promise.resolve();
    const request = this.#seekRequest;
    const task = this.#seekQueue.catch(() => undefined).then(async () => {
      if (this.#disposed || request !== this.#seekRequest) return;
      if (target >= this.#media.duration) {
        this.#resumeAfterSeek = false;
        return;
      }
      const frames = await Promise.all(this.#videoSinks.map((sink) => sink.getCanvas(target)));
      if (this.#disposed || request !== this.#seekRequest) return;
      if (!frames[0] || !frames[1]) throw new Error("No frames at requested time.");
      this.#renderer.setDualFrames(frames[0].canvas, frames[1].canvas, this.#media.size, this.#media.size, this.#projection);
      if (this.#resumeAfterSeek) {
        this.#resumeAfterSeek = false;
        await this.play();
      }
    });
    this.#seekQueue = task;
    return task;
  }

  private currentPosition() {
    return this.#playing
      ? Math.min(this.#media.duration, this.#clockMedia + this.wallTime() - this.#clockWall)
      : this.#position;
  }

  private async runVideo(generation: number) {
    const iterators = this.#videoSinks.map((sink) => sink.canvases(this.#position)) as [MediaIterator, MediaIterator];
    iterators.forEach((iterator) => this.#iterators.add(iterator));
    try {
      while (this.active(generation)) {
        const [first, second] = await Promise.all(iterators.map((iterator) => iterator.next()));
        if (first.done || second.done || !this.active(generation)) break;
        const left = first.value as WrappedCanvas;
        const right = second.value as WrappedCanvas;
        await this.waitUntil(Math.max(left.timestamp, right.timestamp), generation);
        if (!this.active(generation)) break;
        this.#renderer.setDualFrames(left.canvas, right.canvas, this.#media.size, this.#media.size, this.#projection);
        this.onPlayback?.();
      }
    } finally {
      iterators.forEach((iterator) => this.#iterators.delete(iterator));
    }
  }

  private async runAudio(generation: number) {
    if (!this.#audioSink || this.#media.audioStart === undefined) return;
    const iterator = this.#audioSink.buffers(Math.max(this.#position, this.#media.audioStart)) as MediaIterator;
    this.#iterators.add(iterator);
    try {
      while (this.active(generation)) {
        const result = await iterator.next();
        if (result.done || !this.active(generation)) break;
        const wrapped = result.value as WrappedAudioBuffer;
        while (this.active(generation) && wrapped.timestamp - this.currentPosition() > AUDIO_LOOKAHEAD_SECONDS) {
          await this.delay(50);
        }
        if (this.active(generation)) this.scheduleAudio(wrapped);
      }
    } finally {
      this.#iterators.delete(iterator);
    }
  }

  private scheduleAudio({ buffer, timestamp, duration }: WrappedAudioBuffer) {
    if (!this.#audioContext || !this.#gain) return;
    const source = this.#audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#gain);
    const offset = Math.max(0, this.#clockMedia - timestamp);
    if (offset >= duration) return;
    const when = Math.max(this.#audioContext.currentTime, this.#clockWall + timestamp - this.#clockMedia + offset);
    source.addEventListener("ended", () => this.#audioSources.delete(source), { once: true });
    this.#audioSources.add(source);
    source.start(when, offset);
  }

  private async waitUntil(timestamp: number, generation: number) {
    while (this.active(generation)) {
      const remaining = timestamp - this.currentPosition();
      if (remaining <= 0) return;
      await this.delay(Math.min(50, remaining * 1000));
    }
  }

  private delay(milliseconds: number) {
    return new Promise<void>((resolve) => {
      const id = window.setTimeout(() => { this.#delays.delete(id); resolve(); }, milliseconds);
      this.#delays.set(id, resolve);
    });
  }

  private updateTimeline = () => {
    if (!this.#playing || this.#disposed) return;
    this.#position = this.currentPosition();
    this.updateControls();
    if (this.#position >= this.#media.duration) {
      this.#playing = false;
      this.cancelPipelines();
      this.updateControls();
      return;
    }
    this.#animationFrame = requestAnimationFrame(this.updateTimeline);
  };

  private updateControls() {
    const { play, seek, time } = this.#elements;
    if (!play || !seek || !time) return;
    seek.min = String(this.#media.start);
    seek.max = String(this.#media.duration);
    seek.value = String(this.#position);
    time.textContent = `${formatTime(this.#position)} / ${formatTime(this.#media.duration)}`;
    const label = this.#position >= this.#media.duration ? this.#copy.replay : this.#playing ? this.#copy.pause : this.#copy.play;
    play.textContent = label;
    play.setAttribute("aria-label", label);
  }

  private active(generation: number) {
    return !this.#disposed && !this.#failed && this.#playing && generation === this.#generation;
  }

  private cancelPipelines() {
    this.#generation += 1;
    for (const iterator of this.#iterators) void iterator.return(undefined);
    this.#iterators.clear();
    for (const source of this.#audioSources) {
      try { source.stop(); } catch { /* Source may already have ended. */ }
      source.disconnect();
    }
    this.#audioSources.clear();
    if (this.#animationFrame !== undefined) cancelAnimationFrame(this.#animationFrame);
    this.#animationFrame = undefined;
    for (const [id, resolve] of this.#delays) { clearTimeout(id); resolve(); }
    this.#delays.clear();
  }

  private fail() {
    if (this.#disposed || this.#failed) return;
    this.#position = this.currentPosition();
    this.#playing = false;
    this.#failed = true;
    this.onFailure?.();
    this.cancelPipelines();
    if (this.#elements.play) this.#elements.play.disabled = true;
    if (this.#elements.seek) this.#elements.seek.disabled = true;
    this.#elements.status.textContent = this.#copy.playbackFailed;
  }

  async dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#seekRequest += 1;
    this.#playing = false;
    this.cancelPipelines();
    this.#listeners.splice(0).forEach((remove) => remove());
    this.#gain?.disconnect();
    this.#media.input.dispose();
    if (this.#audioContext && this.#audioContext.state !== "closed") {
      try { await this.#audioContext.close(); } catch { /* Best effort during teardown. */ }
    }
  }
}
