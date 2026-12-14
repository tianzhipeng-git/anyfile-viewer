import type { WaveInfo } from "./types";
import { ProbeReader, fourCC } from "./probe-io";

interface MsAdpcm { format: number; channels: number; sampleRate: number; blockAlign: number }

/** IMA/MS ADPCM in a RIFF/WAVE container: `fmt ` codes 0x0002 (MS) and 0x0011 (IMA). */
export async function inspectWaveAdpcm({ file, signal }: { file: File; signal: AbortSignal }): Promise<WaveInfo | null> {
  try {
    const reader = new ProbeReader(file, signal), head = await reader.read(0, 12);
    if (fourCC(head) !== "RIFF" || fourCC(head, 8) !== "WAVE" || head.getUint32(4, true) + 8 !== file.size) return null;
    let fmt: MsAdpcm | null = null, dataBytes: number | undefined;
    for (let offset = 12; offset + 8 <= file.size;) {
      const chunk = await reader.read(offset, 8), id = fourCC(chunk), size = chunk.getUint32(4, true);
      if (id === "fmt ") {
        if (fmt || size < 16) return null;
        const view = await reader.read(offset + 8, Math.min(size, 40));
        const format = view.getUint16(0, true), channels = view.getUint16(2, true);
        const sampleRate = view.getUint32(4, true), blockAlign = view.getUint16(12, true);
        if (format !== 2 && format !== 17) return null;
        if (![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 96000 || blockAlign < 8) return null;
        fmt = { format, channels, sampleRate, blockAlign };
      } else if (id === "data") {
        if (dataBytes !== undefined) return null;
        dataBytes = size;
      }
      offset += 8 + size + (size & 1);
    }
    if (!fmt || dataBytes === undefined) return null;
    // Samples per block: MS ADPCM stores 7-byte header per channel then 2 samples per byte; IMA stores 4 bytes per channel then 2 samples per byte.
    const { channels, blockAlign } = fmt;
    const samplesPerBlock = (fmt.format === 17 ? (blockAlign - 4 * channels) * 2 : (blockAlign - 7 * channels) * 2) / channels + 1;
    const blocks = Math.floor(dataBytes / blockAlign);
    if (!(samplesPerBlock > 0) || !blocks) return null;
    return { codec: fmt.format === 17 ? "adpcm_ima_wav" : "adpcm_ms", channels, sampleRate: fmt.sampleRate, duration: (blocks * samplesPerBlock) / fmt.sampleRate };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return null;
  }
}
