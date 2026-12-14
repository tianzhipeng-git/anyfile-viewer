import { forEachChunk, Uint32Builder, type StreamSource } from "./typed-buffers";

export interface ParsedOffResult {
  positions: Float32Array;
  indices: Uint32Array;
}

const MAX_VERTICES = 2_000_000;
const MAX_FACES = 1_000_000;
const MAX_INDICES = 6_000_000;
const MAX_POLYGON = 10_000;

export async function parseOffStreaming(
  source: StreamSource,
): Promise<{ result: ParsedOffResult; transferables: Transferable[] }> {
  const decoder = new TextDecoder("utf-8");
  let phase: "magic" | "vcount" | "fcount" | "ecount" | "vertices" | "faceCount" | "faceIndices" | "done" = "magic";
  let vertexCount = 0;
  let faceCount = 0;
  let positions = new Float32Array(0);
  let posCursor = 0;
  let indices = new Uint32Builder(16, MAX_INDICES);
  let facesRead = 0;
  let polyRemaining = 0;
  let polyFirst = 0;
  let polyPrev = 0;
  let polyIndex = 0;

  let inComment = false;
  let token = "";

  const parseNum = (raw: string): number => {
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error("Invalid number");
    return value;
  };

  const handleToken = (tok: string) => {
    switch (phase) {
      case "magic":
        if (tok !== "OFF") throw new Error("Invalid OFF");
        phase = "vcount";
        return;
      case "vcount": {
        const v = parseNum(tok);
        if (!Number.isInteger(v) || v <= 0) throw new Error("Invalid count");
        if (v > MAX_VERTICES) throw new RangeError("OFF vertex budget");
        vertexCount = v;
        phase = "fcount";
        return;
      }
      case "fcount": {
        const f = parseNum(tok);
        if (!Number.isInteger(f) || f <= 0) throw new Error("Invalid count");
        if (f > MAX_FACES) throw new RangeError("OFF face budget");
        faceCount = f;
        phase = "ecount";
        return;
      }
      case "ecount":
        parseNum(tok);
        positions = new Float32Array(vertexCount * 3);
        indices = new Uint32Builder(Math.min(faceCount * 3, MAX_INDICES), MAX_INDICES);
        phase = "vertices";
        return;
      case "vertices":
        positions[posCursor++] = parseNum(tok);
        if (posCursor === positions.length) phase = "faceCount";
        return;
      case "faceCount": {
        const count = parseNum(tok);
        if (!Number.isInteger(count) || count < 3 || count > MAX_POLYGON) throw new Error("Invalid polygon");
        polyRemaining = count;
        polyIndex = 0;
        phase = "faceIndices";
        return;
      }
      case "faceIndices": {
        const idx = parseNum(tok);
        if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) throw new Error("Invalid index");
        if (polyIndex === 0) polyFirst = idx;
        else if (polyIndex === 1) polyPrev = idx;
        else {
          indices.push3(polyFirst, polyPrev, idx);
          polyPrev = idx;
        }
        polyIndex++;
        if (polyIndex === polyRemaining) {
          facesRead++;
          phase = facesRead === faceCount ? "done" : "faceCount";
        }
        return;
      }
      case "done":
        throw new Error("Unsupported OFF attributes");
    }
  };

  const scanText = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (inComment) {
        if (code === 10) inComment = false;
        continue;
      }
      if (code === 35) { // '#'
        if (token) { handleToken(token); token = ""; }
        inComment = true;
        continue;
      }
      if (code <= 32) {
        if (token) { handleToken(token); token = ""; }
        continue;
      }
      token += text[i];
      if (token.length > 128) throw new RangeError("OFF token budget");
    }
  };

  await forEachChunk(source, (chunk) => {
    scanText(decoder.decode(chunk, { stream: true }));
  });
  scanText(decoder.decode());
  if (token) { handleToken(token); token = ""; }
  if ((phase as string) !== "done") throw new Error("Incomplete OFF");

  const finalIndices = indices.finish();
  return {
    result: { positions, indices: finalIndices },
    transferables: [positions.buffer, finalIndices.buffer],
  };
}
