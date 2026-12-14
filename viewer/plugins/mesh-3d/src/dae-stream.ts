import { forEachChunk, type StreamSource } from "./typed-buffers";

const OPEN_TAG = "<float_array";
const CLOSE_TAG = "</float_array>";
const MAX_SCALARS = 12_000_000;

export interface StreamedDaeResult {
  xml: string;
  floatArrays: Map<string, Float32Array>;
}

/**
 * Streams a COLLADA XML source in chunks, extracting `<float_array>` numeric
 * payloads directly into `Float32Array`s so the XML DOM parser never has to
 * materialize tens of megabytes of text nodes or split huge string arrays.
 */
export async function streamDaeXml(source: StreamSource): Promise<StreamedDaeResult> {
  const decoder = new TextDecoder("utf-8");
  const floatArrays = new Map<string, Float32Array>();
  const xmlParts: string[] = [];

  let state: "xml" | "openTag" | "floats" = "xml";
  let pending = "";
  let currentKey = "";
  let numToken = "";
  let totalScalars = 0;
  let arrayCounter = 0;

  const flushNumber = () => {
    if (!numToken) return;
    const val = Number(numToken);
    numToken = "";
    if (!Number.isFinite(val)) return;
    if (++totalScalars > MAX_SCALARS) throw new RangeError("Scene scalar budget");
    floatValues.push(val);
  };

  let floatValues = new GrowableFloat32(MAX_SCALARS);

  const processBuffer = (final: boolean) => {
    while (pending.length > 0) {
      if (state === "xml") {
        const idx = pending.indexOf(OPEN_TAG);
        if (idx < 0) {
          if (final) {
            xmlParts.push(pending);
            pending = "";
          } else if (pending.length > OPEN_TAG.length) {
            const safe = pending.length - OPEN_TAG.length;
            xmlParts.push(pending.slice(0, safe));
            pending = pending.slice(safe);
          }
          return;
        }
        // Ensure `<float_array` is followed by whitespace or `>` (not e.g. `<float_array2`)
        if (idx + OPEN_TAG.length >= pending.length && !final) {
          if (idx > 0) {
            xmlParts.push(pending.slice(0, idx));
            pending = pending.slice(idx);
          }
          return;
        }
        const nextChar = pending[idx + OPEN_TAG.length];
        if (nextChar && !/[\s>/]/.test(nextChar)) {
          xmlParts.push(pending.slice(0, idx + OPEN_TAG.length));
          pending = pending.slice(idx + OPEN_TAG.length);
          continue;
        }
        if (idx > 0) xmlParts.push(pending.slice(0, idx));
        pending = pending.slice(idx);
        state = "openTag";
        continue;
      }

      if (state === "openTag") {
        const gt = pending.indexOf(">");
        if (gt < 0) {
          if (final) {
            xmlParts.push(pending);
            pending = "";
          }
          return;
        }
        const tag = pending.slice(0, gt + 1);
        xmlParts.push(tag);
        pending = pending.slice(gt + 1);
        if (tag.endsWith("/>")) {
          state = "xml";
          continue;
        }
        const countMatch = /\bcount\s*=\s*["'](\d+)["']/.exec(tag);
        const initialCap = countMatch ? Math.min(Number(countMatch[1]), MAX_SCALARS) : 64;
        floatValues = new GrowableFloat32(MAX_SCALARS, initialCap);
        currentKey = `__AF_FA_${arrayCounter++}__`;
        numToken = "";
        state = "floats";
        continue;
      }

      // state === "floats"
      const closeIdx = pending.indexOf(CLOSE_TAG);
      if (closeIdx < 0) {
        if (final) {
          scanFloats(pending);
          flushNumber();
          floatArrays.set(currentKey, floatValues.finish());
          xmlParts.push(currentKey);
          pending = "";
          state = "xml";
          return;
        }
        if (pending.length > CLOSE_TAG.length) {
          const safe = pending.length - CLOSE_TAG.length;
          scanFloats(pending.slice(0, safe));
          pending = pending.slice(safe);
        }
        return;
      }

      scanFloats(pending.slice(0, closeIdx));
      flushNumber();
      floatArrays.set(currentKey, floatValues.finish());
      xmlParts.push(currentKey, CLOSE_TAG);
      pending = pending.slice(closeIdx + CLOSE_TAG.length);
      state = "xml";
    }
  };

  const scanFloats = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code <= 32) {
        if (numToken) flushNumber();
      } else {
        numToken += text[i];
        if (numToken.length > 64) throw new RangeError("Scene scalar token budget");
      }
    }
  };

  await forEachChunk(source, (chunk) => {
    pending += decoder.decode(chunk, { stream: true });
    processBuffer(false);
  });
  pending += decoder.decode();
  processBuffer(true);

  return { xml: xmlParts.join(""), floatArrays };
}

class GrowableFloat32 {
  private buf: Float32Array;
  private count = 0;
  private readonly max: number;

  constructor(max: number, initial = 64) {
    this.max = max;
    this.buf = new Float32Array(Math.min(Math.max(16, initial), max));
  }

  push(value: number): void {
    if (this.count >= this.max) throw new RangeError("Scene scalar budget");
    if (this.count === this.buf.length) {
      const next = new Float32Array(Math.min(this.max, this.buf.length * 2));
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.count++] = value;
  }

  finish(): Float32Array {
    if (this.count === this.buf.length) return this.buf;
    return this.buf.slice(0, this.count);
  }
}
