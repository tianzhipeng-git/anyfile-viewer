import type { ProbeViewerContext } from "@anyfile/viewer-protocol";
import { ProbeReader } from "@anyfile/ffmpeg-playback/probe-io";

export interface FlvInfo {
  width: number;
  height: number;
  videoCodec: "flv1" | "h264";
  audio: boolean;
  audioCodec: "mp3" | "aac" | "";
  channels: number;
  sampleRate: number;
}

interface Metadata { width?: number; height?: number; videocodecid?: number; audiocodecid?: number; audiosamplerate?: number; stereo?: boolean }

const MAX_METADATA = 32 * 1024;
const VIDEO_CODECS: Record<number, "flv1" | "h264"> = { 2: "flv1", 7: "h264" };
const AUDIO_CODECS: Record<number, "mp3" | "aac"> = { 2: "mp3", 10: "aac" };

/** Minimal AMF0 reader for the onMetaData object; returns null on any unsupported type. */
function readMetadata(bytes: Uint8Array, start: number, end: number): Metadata | null {
  let offset = start;
  const view = () => new DataView(bytes.buffer, bytes.byteOffset + offset);
  const number = () => { if (offset + 8 > end) throw 0; const value = view().getFloat64(0); offset += 8; return value; };
  const text = () => { if (offset + 2 > end) throw 0; const length = view().getUint16(0); offset += 2; if (offset + length > end) throw 0; const value = new TextDecoder().decode(bytes.subarray(offset, offset + length)); offset += length; return value; };
  try {
    if (bytes[offset++] !== 0x02) return null; // AMF0 string holding the script name
    if (text() !== "onMetaData" || bytes[offset++] !== 0x08) return null; // ECMA array follows
    offset += 4; // approximate key count
    const meta: Metadata = {};
    while (offset + 3 <= end) {
      if (bytes[offset] === 0 && bytes[offset + 1] === 0 && bytes[offset + 2] === 0x09) break; // object-end marker
      const key = text(), type = bytes[offset++];
      if (type === 0x00) {
        const value = number();
        if (key === "width") meta.width = value;
        else if (key === "height") meta.height = value;
        else if (key === "videocodecid") meta.videocodecid = value;
        else if (key === "audiocodecid") meta.audiocodecid = value;
        else if (key === "audiosamplerate") meta.audiosamplerate = value;
      } else if (type === 0x01) { if (offset >= end) return null; if (key === "stereo") meta.stereo = bytes[offset] !== 0; offset += 1; }
      else if (type === 0x02) { text(); }
      else if (type === 0x05 || type === 0x06) { /* null / undefined */ }
      else if (type === 0x0b) offset += 10;
      else return null;
    }
    return meta;
  } catch { return null; }
}

/** FLV header + onMetaData scan plus first video/audio tag codec cross-check. */
export async function inspectFlv({ file, signal }: ProbeViewerContext): Promise<FlvInfo | null> {
  try {
    const length = Math.min(file.size, MAX_METADATA);
    if (length < 13) return null;
    const view = await new ProbeReader(file, signal).read(0, length);
    const bytes = new Uint8Array(view.buffer, view.byteOffset, length);
    if (bytes[0] !== 0x46 || bytes[1] !== 0x4c || bytes[2] !== 0x56 || bytes[3] !== 0x01 || bytes[4] & 0xfa) return null;
    const hasVideo = Boolean(bytes[4] & 0x01), hasAudio = Boolean(bytes[4] & 0x04);
    const dataOffset = view.getUint32(5);
    if (dataOffset < 9 || dataOffset + 4 > length || view.getUint32(dataOffset) !== 0) return null;
    // Walk the leading tags: parse the onMetaData script tag, then read codec ids from the first media tags.
    let meta: Metadata | null = null, videoId = -1, audioId = -1, offset = dataOffset + 4;
    for (let tags = 0; tags < 64; tags++) {
      if (offset + 11 > length) break;
      const type = bytes[offset], size = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
      const payload = offset + 11, end = payload + size;
      if (end > length) break;
      if (type === 18) { if (!meta) meta = readMetadata(bytes, payload, end); }
      else if (type === 9) { if (videoId < 0) videoId = bytes[payload] & 0x0f; }
      else if (type === 8) { if (audioId < 0) audioId = (bytes[payload] >> 4) & 0x0f; }
      else return null;
      if (meta && videoId >= 0 && (!hasAudio || audioId >= 0)) break;
      offset = end + 4;
    }
    if (!meta) return null;
    const codecId = videoId >= 0 ? videoId : meta.videocodecid;
    const videoCodec = codecId !== undefined ? VIDEO_CODECS[codecId] : undefined;
    const width = meta.width ?? 0, height = meta.height ?? 0;
    if (!videoCodec || !hasVideo || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > 1920 * 1080) return null;
    if (audioId >= 0 && meta.audiocodecid !== undefined && (meta.audiocodecid & 0x0f) !== audioId) return null;
    const audioCodecId = audioId >= 0 ? audioId : meta.audiocodecid;
    const audioCodec = hasAudio ? (audioCodecId !== undefined ? AUDIO_CODECS[audioCodecId] : undefined) : "";
    if (hasAudio && !audioCodec) return null;
    const sampleRate = meta.audiosamplerate ?? 0, channels = hasAudio && meta.stereo === false ? 1 : hasAudio ? 2 : 0;
    if (hasAudio && (sampleRate < 8000 || sampleRate > 96000)) return null;
    return { width, height, videoCodec, audio: hasAudio, audioCodec: audioCodec ?? "", channels, sampleRate };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return null;
  }
}
