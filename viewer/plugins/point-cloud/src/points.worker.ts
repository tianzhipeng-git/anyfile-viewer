import { readLas } from "./las";
import { readPcd } from "./pcd";
import { PointSampler } from "./sampler";

function emitSnapshot(sampler: PointSampler, done: boolean) {
  const result = sampler.snapshot();
  const transfer: Transferable[] = [result.positions.buffer];
  if (result.colors) transfer.push(result.colors.buffer);
  if (result.intensities) transfer.push(result.intensities.buffer);
  self.postMessage({ ...result, done }, { transfer });
}

async function readXyz(file: File) {
  const sampler = new PointSampler();
  let lastSent = 0;
  const line = (text: string) => {
    if (text.length > 65536) throw new RangeError("Line budget");
    text = text.trim();
    if (!text || text.startsWith("#")) return;
    const tokens = text.split(/\s+/);
    if (tokens.length < 3) throw new Error("Invalid point record");
    const x = Number(tokens[0]);
    const y = Number(tokens[1]);
    const z = Number(tokens[2]);
    let rgb: [number, number, number] | undefined;
    let intensity: number | undefined;
    if (tokens.length >= 6) {
      const r = Number(tokens[3]);
      const g = Number(tokens[4]);
      const b = Number(tokens[5]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) rgb = [r, g, b];
      if (tokens.length >= 7) {
        const i = Number(tokens[6]);
        if (Number.isFinite(i)) intensity = i;
      }
    } else if (tokens.length === 4) {
      const i = Number(tokens[3]);
      if (Number.isFinite(i)) intensity = i;
    }
    sampler.add(x, y, z, rgb, intensity);
    if (sampler.count === 4096 || sampler.count - lastSent >= 200_000) {
      emitSnapshot(sampler, false);
      lastSent = sampler.count;
    }
  };
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let start = 0;
      let end: number;
      while ((end = pending.indexOf("\n", start)) >= 0) {
        line(pending.slice(start, end));
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > 65536) throw new RangeError("Line budget");
    }
    pending += decoder.decode();
    if (pending.trim()) line(pending);
    if (!sampler.count) throw new Error("Incomplete point cloud");
    emitSnapshot(sampler, true);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

async function readPcdFile(file: File) {
  await readPcd(
    {
      size: file.size,
      async read(offset, length) {
        return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
      },
    },
    { onProgress: emitSnapshot },
  );
}

self.onmessage = ({ data }: MessageEvent<File>) => {
  const extension = data.name.split(".").pop()?.toLowerCase();
  const pending = extension === "laz"
    ? import("./laz").then(module => module.readLaz(data, emitSnapshot))
    : extension === "las"
      ? readLas(data, emitSnapshot)
      : extension === "pcd"
        ? readPcdFile(data)
        : readXyz(data);
  void pending.catch(error => self.postMessage({ error: error instanceof RangeError ? "resource-limit" : "invalid-file" }));
};
