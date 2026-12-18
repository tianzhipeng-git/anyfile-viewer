// Shared fixtures and process harnesses for the CLI/MCP end-to-end suites.
import { execFile, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";

const execFileAsync = promisify(execFile);
export const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(AGENT_ROOT, "../..");
export const CLI_ENTRY = resolve(AGENT_ROOT, "src/cli.ts");

const sample = (path: string) => resolve(REPO_ROOT, "viewer/plugins", path);
export const PLIST_SAMPLE = sample("plist/examples/app-config.binary.plist");
export const SQLITE_SAMPLE = sample("sqlite/examples/sample.sqlite");
export const PST_SAMPLE = sample("pst/examples/dist-list.pst");
export const SAV_SAMPLE = sample("stat-data/examples/iris.sav");
export const HDR_SAMPLE = sample("hdr-image/examples/studio-gradient.hdr");
export const GEOTIFF_SAMPLE = sample("general-raster/examples/sample-geotiff.tiff");
export const PSD_SAMPLE = sample("photoshop/examples/sample_640×426.psd");
export const CAD2D_SAMPLE = sample("cad-2d/examples/sample.dxf");
export const AUDIO_SAMPLE = sample("browser-audio/examples/mp3-cbr.mp3");
export const MKV_SUBTITLE_SAMPLE = sample("non-native-video/examples/mkv-avc-aac-subtitles.mkv");
export const IMAGE_SAMPLE = sample("browser-image/examples/animated.webp");

export async function runCli(args: readonly string[], env?: Record<string, string | undefined>) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      timeout: 20_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

export type ZipEntry = { readonly name: string; readonly data: Uint8Array };

export function createStoredZip(entries: readonly ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const sum = crc32(data) >>> 0;
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.byteLength, 18);
    local.writeUInt32LE(data.byteLength, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(data.byteLength, 20);
    central.writeUInt32LE(data.byteLength, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralParts.push(central);
    offset += local.byteLength + data.byteLength;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export type McpResponse = Record<string, unknown>;

/** Minimal JSON-RPC client over a spawned `anyfile mcp` subprocess. */
export function startMcpServer(args: readonly string[], cwd: string) {
  const child = spawn(process.execPath, [CLI_ENTRY, "mcp", ...args], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const pending = new Map<number, (msg: McpResponse) => void>();
  const unsolicited: McpResponse[] = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newlineIdx = buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (line) {
        const parsed = JSON.parse(line) as McpResponse;
        const id = typeof parsed.id === "number" ? parsed.id : undefined;
        const resolveFn = id === undefined ? undefined : pending.get(id);
        if (id !== undefined && resolveFn) {
          pending.delete(id);
          resolveFn(parsed);
        } else {
          unsolicited.push(parsed);
        }
      }
      newlineIdx = buffer.indexOf("\n");
    }
  });

  let nextId = 1;
  const rpc = (method: string, params?: Record<string, unknown>) => {
    const id = nextId++;
    return new Promise<McpResponse>((resolveFn, rejectFn) => {
      const timer = setTimeout(() => rejectFn(new Error(`MCP RPC timeout for ${method}`)), 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolveFn(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  };

  return { child, rpc, unsolicited };
}

/** Text payload of a `tools/call` result. */
export function toolText(response: McpResponse): string {
  return (response.result as { content: { text: string }[] }).content[0].text;
}
