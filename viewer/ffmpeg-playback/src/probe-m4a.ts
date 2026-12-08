import type { M4aInfo } from "./types";
import { ProbeReader, fourCC } from "./probe-io";

const TOP_LEVEL = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide"]);
const PARENT = new Set(["trak", "mdia", "minf", "stbl"]);
const MAX_BOXES = 256;

interface Box { type: string; payload: number; end: number }

/** M4A/MP4 audio-only with a single ALAC track and no video track. */
export async function inspectM4aAlac({ file, signal }: { file: File; signal: AbortSignal }): Promise<M4aInfo | null> {
  try {
    const reader = new ProbeReader(file, signal);
    let count = 0;
    const read = async (offset: number, length: number) => {
      if (++count > MAX_BOXES) throw new Error("Too many boxes");
      return reader.read(offset, length);
    };
    const box = async (offset: number, end: number): Promise<Box | null> => {
      const header = await read(offset, 8);
      let size = header.getUint32(0), payload = offset + 8;
      if (size === 1) { size = Number((await read(offset + 8, 8)).getBigUint64(0)); payload = offset + 16; }
      else if (size === 0) size = end - offset;
      if (size < payload - offset || offset + size > end) throw new Error("Bad box size");
      return { type: fourCC(header, 4), payload, end: offset + size };
    };
    const children = async function* (start: number, end: number) {
      for (let offset = start; offset + 8 <= end;) { const next = await box(offset, end); if (!next) return; yield next; offset = next.end; }
    };

    let seenFtyp = false, moov: Box | null = null;
    for await (const top of children(0, file.size)) {
      if (!TOP_LEVEL.has(top.type) || (top.type === "ftyp" && seenFtyp)) return null;
      if (top.type === "ftyp") seenFtyp = true; else if (!seenFtyp) return null;
      if (top.type === "moov") { if (moov) return null; moov = top; }
    }
    if (!moov) return null;

    let audioTracks = 0, hasVideo = false, hasAlac = false, timescale = 0, duration = 0, channels = 0, sampleRate = 0;
    const walk = async (start: number, end: number): Promise<void> => {
      for await (const child of children(start, end)) {
        if (PARENT.has(child.type)) await walk(child.payload, child.end);
        else if (child.type === "mdhd") {
          const version = (await read(child.payload, 1)).getUint8(0);
          const head = await read(child.payload + (version === 1 ? 20 : 12), version === 1 ? 12 : 8);
          timescale = head.getUint32(0); duration = version === 1 ? Number(head.getBigUint64(4)) : head.getUint32(4);
        } else if (child.type === "hdlr") {
          const handler = fourCC(await read(child.payload + 8, 4));
          if (handler === "vide") hasVideo = true; else if (handler === "soun") audioTracks++;
        } else if (child.type === "stsd") {
          const entry = await read(child.payload + 8, 8);
          if (fourCC(entry, 4) !== "alac") continue;
          // AudioSampleEntry: 6 reserved + 2 data-reference bytes, then the alac box (8-byte header + 4 version/flags + 24 config).
          // AudioSampleEntry body: 28 bytes of fixed fields after the 8-byte box header.
          const config = await read(child.payload + 8 + entry.getUint32(0) - 24, 24);
          channels = config.getUint8(9); sampleRate = config.getUint32(20); hasAlac = true;
        }
      }
    };
    await walk(moov.payload, moov.end);
    if (hasVideo || audioTracks !== 1 || !hasAlac || !timescale || !duration) return null;
    if (![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 96000) return null;
    return { codec: "alac", channels, sampleRate, duration: duration / timescale };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return null;
  }
}
