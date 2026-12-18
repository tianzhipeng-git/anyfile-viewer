// @vitest-environment node
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AgentService } from "./agent-core";
import { runCli as runCliInProcess } from "./cli-main";
import { runMcpServer } from "./mcp";
import { readPngDimensions } from "./png";

const execFileAsync = promisify(execFile);
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(AGENT_ROOT, "../..");
const CLI_ENTRY = resolve(AGENT_ROOT, "src/cli.ts");

const PLIST_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/plist/examples/app-config.binary.plist");
const SQLITE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples/sample.sqlite");
const PST_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/pst/examples/dist-list.pst");
const SAV_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/stat-data/examples/iris.sav");
const HDR_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/hdr-image/examples/studio-gradient.hdr");
const GEOTIFF_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/general-raster/examples/sample-geotiff.tiff");
const PSD_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples/sample_640×426.psd");
const CAD2D_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/cad-2d/examples/sample.dxf");
const AUDIO_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/browser-audio/examples/mp3-cbr.mp3");
const MKV_SUBTITLE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/non-native-video/examples/mkv-avc-aac-subtitles.mkv");
const IMAGE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/browser-image/examples/animated.webp");

async function runCli(args: readonly string[], env?: Record<string, string | undefined>) {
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

// Each case spawns several CLI processes and workers; the default 5 s is too tight under `pnpm check`.
describe("@anyfile/agent CLI & MCP end-to-end", { timeout: 60_000 }, () => {
  let tempDir = "";

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-agent-e2e-"));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("inspects and reads binary plist, sqlite, and pst via CLI subprocess", async () => {
    const inspectPlist = await runCli(["inspect", PLIST_SAMPLE]);
    expect(inspectPlist.exitCode).toBe(0);
    const plistInfo = JSON.parse(inspectPlist.stdout);
    expect(plistInfo.pluginId).toBe("apple-plist");
    expect(plistInfo.matchedBy).toBe("extension");
    expect(plistInfo.capabilities).toContain("read");

    const readPlist = await runCli(["read", PLIST_SAMPLE]);
    expect(readPlist.exitCode).toBe(0);
    expect(readPlist.stdout.length).toBeGreaterThan(0);

    const inspectSqlite = await runCli(["inspect", SQLITE_SAMPLE]);
    expect(inspectSqlite.exitCode).toBe(0);
    const sqliteInfo = JSON.parse(inspectSqlite.stdout);
    expect(sqliteInfo.pluginId).toBe("sqlite-database");
    expect(sqliteInfo.capabilities).toContain("query");

    const querySqlite = await runCli(["query", SQLITE_SAMPLE, "--sql", "SELECT name FROM users ORDER BY id"]);
    expect(querySqlite.exitCode).toBe(0);
    expect(querySqlite.stdout).toContain("Alice");

    const writeSqlite = await runCli(["query", SQLITE_SAMPLE, "--sql", "DROP TABLE users"]);
    expect(writeSqlite.exitCode).not.toBe(0);
    expect(writeSqlite.stderr || writeSqlite.stdout).toMatch(/unsupported-capability|access-denied/);

    const inspectPst = await runCli(["inspect", PST_SAMPLE]);
    expect(inspectPst.exitCode).toBe(0);
    const pstInfo = JSON.parse(inspectPst.stdout);
    expect(pstInfo.pluginId).toBe("outlook-pst");
    expect(pstInfo.targets.length).toBeGreaterThan(0);

    const inspectSav = await runCli(["inspect", SAV_SAMPLE]);
    expect(inspectSav.exitCode).toBe(0);
    const savInfo = JSON.parse(inspectSav.stdout);
    expect(savInfo.pluginId).toBe("statistical-data");
    expect(savInfo.capabilities).toContain("read");

    const readSav = await runCli(["read", SAV_SAMPLE, "--max-bytes", "2048"]);
    expect(readSav.exitCode).toBe(0);
    expect(readSav.stdout.length).toBeGreaterThan(0);

    // geotiff's `web-worker` dependency reads `workerData` at import time inside the worker thread.
    const inspectTiff = await runCli(["inspect", GEOTIFF_SAMPLE]);
    expect(inspectTiff.exitCode).toBe(0);
    expect(JSON.parse(inspectTiff.stdout).pluginId).toBe("general-raster");

    // SQL comment starting with -- and explicitly passed symlink target.
    const commentedSql = await runCli(["query", SQLITE_SAMPLE, "--sql", "-- leading comment\nSELECT name FROM users ORDER BY id"]);
    expect(commentedSql.exitCode).toBe(0);
    expect(commentedSql.stdout).toContain("Alice");

    const badMaxBytes = await runCli(["read", PLIST_SAMPLE, "--max-bytes", "abc"]);
    expect(badMaxBytes.exitCode).toBe(1);
    expect(JSON.parse(badMaxBytes.stderr).code).toBe("invalid-argument");

    const linkPath = join(tempDir, "linked.plist");
    await symlink(PLIST_SAMPLE, linkPath);
    const inspectLink = await runCli(["inspect", linkPath]);
    expect(inspectLink.exitCode).toBe(0);
    expect(JSON.parse(inspectLink.stdout).pluginId).toBe("apple-plist");
  });

  it("reports render engines and batch-inspects several CLI paths in one call", async () => {
    // Single inspect exposes renderEngines: chromium always, node-pixel only for native renderers.
    const sqliteInfo = JSON.parse((await runCli(["inspect", SQLITE_SAMPLE])).stdout);
    expect(sqliteInfo.renderEngines).toContain("chromium");

    const psdInfo = JSON.parse((await runCli(["inspect", PSD_SAMPLE])).stdout);
    expect(psdInfo.capabilities).toContain("render");
    expect(psdInfo.renderEngines).toEqual(expect.arrayContaining(["chromium", "node-pixel"]));

    // Multiple positional paths return a per-path array, mixing success and errors.
    const missingPath = join(tempDir, "does-not-exist.sqlite");
    const batch = await runCli(["inspect", SQLITE_SAMPLE, PLIST_SAMPLE, missingPath]);
    expect(batch.exitCode).toBe(0);
    const batchResults = JSON.parse(batch.stdout);
    expect(Array.isArray(batchResults)).toBe(true);
    expect(batchResults).toHaveLength(3);
    expect(batchResults[0]).toMatchObject({ path: SQLITE_SAMPLE });
    expect(batchResults[0].result.pluginId).toBe("sqlite-database");
    expect(batchResults[1].result.pluginId).toBe("apple-plist");
    expect(batchResults[2].path).toBe(missingPath);
    expect(batchResults[2].error).toBeTruthy();
  });

  it("falls back to magic bytes when file has no extension and writes --out file", async () => {
    const noExtPath = join(tempDir, "mystery-blob");
    await copyFile(SQLITE_SAMPLE, noExtPath);

    const inspected = await runCli(["inspect", noExtPath]);
    expect(inspected.exitCode).toBe(0);
    const info = JSON.parse(inspected.stdout);
    expect(info.pluginId).toBe("sqlite-database");
    expect(info.matchedBy).toBe("magic");

    const outPath = join(tempDir, "query-out.md");
    const queried = await runCli(["query", noExtPath, "--sql", "SELECT name FROM users ORDER BY id", "--out", outPath]);
    expect(queried.exitCode).toBe(0);
    const written = await readFile(outPath, "utf8");
    expect(written).toContain("Alice");
  });

  it("reports an unrecognized file as unsupported instead of routing it to the hex catch-all", async () => {
    const unknownPath = join(tempDir, "Battery Bracket.sldprt");
    await writeFile(unknownPath, Buffer.from([0x00, 0x53, 0x4c, 0x44, 0xff, 0x00, 0x42, 0x41, 0x44]));

    const inspected = await runCli(["inspect", unknownPath]);
    expect(inspected.exitCode).toBe(1);
    expect(JSON.parse(inspected.stderr).code).toBe("invalid-file");
    expect(inspected.stdout).not.toContain("hex-viewer");

    const rendered = await runCli(["render", unknownPath, "--out", join(tempDir, "unknown.png")]);
    expect(rendered.exitCode).toBe(1);
    expect(JSON.parse(rendered.stderr).code).toBe("invalid-file");

    // Non-extractor plugins (e.g. raster image rendered via Chromium) must still route normally.
    const inspectedImage = await runCli(["inspect", IMAGE_SAMPLE]);
    expect(inspectedImage.exitCode).toBe(0);
    const imageInfo = JSON.parse(inspectedImage.stdout);
    expect(imageInfo.pluginId).toBe("browser-image");
    expect(imageInfo.capabilities).toEqual([]);

    // Audio/video plugins now expose structured ./extract read capability (metadata + subtitles).
    const inspectedAudio = await runCli(["inspect", AUDIO_SAMPLE]);
    expect(inspectedAudio.exitCode).toBe(0);
    const audioInfo = JSON.parse(inspectedAudio.stdout);
    expect(audioInfo.pluginId).toBe("browser-audio");
    expect(audioInfo.capabilities).toEqual(["read"]);

    const readSubtitle = await runCli(["read", MKV_SUBTITLE_SAMPLE, "--target", "subtitle:1"]);
    expect(readSubtitle.exitCode).toBe(0);
    expect(readSubtitle.stdout).toContain("Hello from AnyFile subtitle track.");

    // CAD/3D plugins now expose structured ./extract read capability.
    const inspectedCad = await runCli(["inspect", CAD2D_SAMPLE]);
    expect(inspectedCad.exitCode).toBe(0);
    const cadInfo = JSON.parse(inspectedCad.stdout);
    expect(cadInfo.pluginId).toBe("cad-2d");
    expect(cadInfo.capabilities).toEqual(["read"]);
  });

  it("renders pure-pixel HDR and Photoshop files to bounded PNG via CLI without launching a browser", async () => {
    const hdrOut = join(tempDir, "hdr.png");
    const hdrRes = await runCli(["render", HDR_SAMPLE, "--max-dim", "128", "--out", hdrOut], {
      ANYFILE_BROWSER_PATH: "/nonexistent/browser-must-not-run",
    });
    expect(hdrRes.exitCode).toBe(0);
    const hdrMeta = JSON.parse(hdrRes.stdout);
    expect(hdrMeta.pluginId).toBe("hdr-image");
    expect(hdrMeta.engine).toBe("node-pixel");
    const hdrPng = new Uint8Array(await readFile(hdrOut));
    const hdrDims = readPngDimensions(hdrPng);
    expect(Math.max(hdrDims.width, hdrDims.height)).toBeLessThanOrEqual(128);
    expect(hdrDims.width).toBeGreaterThan(0);
    expect(hdrDims.height).toBeGreaterThan(0);

    const psdOut = join(tempDir, "psd.png");
    const psdRes = await runCli(["render", PSD_SAMPLE, "--max-dim", "200", "--out", psdOut], {
      ANYFILE_BROWSER_PATH: "/nonexistent/browser-must-not-run",
    });
    expect(psdRes.exitCode).toBe(0);
    const psdMeta = JSON.parse(psdRes.stdout);
    expect(psdMeta.pluginId).toBe("photoshop-document");
    expect(psdMeta.engine).toBe("node-pixel");
    const psdPng = new Uint8Array(await readFile(psdOut));
    const psdDims = readPngDimensions(psdPng);
    expect(Math.max(psdDims.width, psdDims.height)).toBeLessThanOrEqual(200);
    expect(psdDims.width).toBeGreaterThan(0);
    expect(psdDims.height).toBeGreaterThan(0);
  });

  it("serves inspect_file, read_file, query_file, render_file over MCP stdio and enforces --allow-dir", async () => {
    const allowedDir = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples");
    const psdAllowedDir = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples");
    const child = spawn(process.execPath, [CLI_ENTRY, "mcp", "--allow-dir", allowedDir, "--allow-dir", psdAllowedDir], {
      cwd: tempDir,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses = new Map<number, (msg: Record<string, unknown>) => void>();
    const errorResponses: Record<string, unknown>[] = [];
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (line) {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const id = typeof parsed.id === "number" ? parsed.id : undefined;
          if (id !== undefined && responses.has(id)) {
            const resolveFn = responses.get(id)!;
            responses.delete(id);
            resolveFn(parsed);
          } else {
            errorResponses.push(parsed);
          }
        }
        newlineIdx = buffer.indexOf("\n");
      }
    });

    let nextId = 1;
    const rpc = (method: string, params?: Record<string, unknown>) => {
      const id = nextId++;
      return new Promise<Record<string, unknown>>((resolveFn, rejectFn) => {
        const timer = setTimeout(() => rejectFn(new Error(`MCP RPC timeout for ${method}`)), 15_000);
        responses.set(id, (msg) => {
          clearTimeout(timer);
          resolveFn(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    };

    try {
      const init = await rpc("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      });
      expect(init.result).toMatchObject({ protocolVersion: "2024-11-05", serverInfo: { name: "anyfile" } });

      const tools = await rpc("tools/list", {});
      const toolNames = ((tools.result as { tools: { name: string }[] }).tools).map((t) => t.name);
      expect(toolNames).toEqual(["list_directory", "inspect_file", "read_file", "search_file", "query_file", "render_file"]);

      // list_directory enumerates an allowed root's entries; file entries carry a full path.
      const listed = await rpc("tools/call", {
        name: "list_directory",
        arguments: { path: allowedDir },
      });
      const listedResult = listed.result as { isError?: boolean; content: { text: string }[] };
      expect(listedResult.isError).toBeUndefined();
      const listedPayload = JSON.parse(listedResult.content[0].text) as {
        path: string;
        entries: { name: string; path: string; kind: string; size?: number }[];
      };
      const sampleEntry = listedPayload.entries.find((entry) => entry.name === "sample.sqlite");
      expect(sampleEntry).toMatchObject({ kind: "file" });
      expect(typeof sampleEntry!.size).toBe("number");

      // list_directory outside every allowed root is denied.
      const listDenied = await rpc("tools/call", {
        name: "list_directory",
        arguments: { path: tempDir },
      });
      const listDeniedResult = listDenied.result as { isError?: boolean; content: { text: string }[] };
      expect(listDeniedResult.isError).toBe(true);
      expect(listDeniedResult.content[0].text).toContain("access-denied");

      // Batch inspect via `paths`: returns a per-path result array.
      const batch = await rpc("tools/call", {
        name: "inspect_file",
        arguments: { paths: [SQLITE_SAMPLE, PSD_SAMPLE, PLIST_SAMPLE] },
      });
      const batchResult = batch.result as { isError?: boolean; content: { text: string }[] };
      expect(batchResult.isError).toBeUndefined();
      const batchPayload = JSON.parse(batchResult.content[0].text) as Array<{
        path: string;
        result?: { pluginId: string };
        error?: { code: string };
      }>;
      expect(batchPayload).toHaveLength(3);
      expect(batchPayload[0].result?.pluginId).toBe("sqlite-database");
      expect(batchPayload[1].result?.pluginId).toBe("photoshop-document");
      // PLIST_SAMPLE is outside the allowed roots, so its per-item error is captured inline.
      expect(batchPayload[2].error?.code).toBe("access-denied");

      // `path` and `paths` together are rejected.
      const conflicting = await rpc("tools/call", {
        name: "inspect_file",
        arguments: { path: SQLITE_SAMPLE, paths: [SQLITE_SAMPLE] },
      });
      const conflictingResult = conflicting.result as { isError?: boolean; content: { text: string }[] };
      expect(conflictingResult.isError).toBe(true);
      expect(conflictingResult.content[0].text).toContain("invalid-argument");

      const rendered = await rpc("tools/call", {
        name: "render_file",
        arguments: { path: PSD_SAMPLE, maxDimension: 160 },
      });
      const renderResult = rendered.result as {
        isError?: boolean;
        content: ({ type: "image"; data: string; mimeType: string } | { type: "text"; text: string })[];
      };
      expect(renderResult.isError).toBeUndefined();
      expect(renderResult.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
      const mcpPng = new Uint8Array(Buffer.from((renderResult.content[0] as { data: string }).data, "base64"));
      const mcpDims = readPngDimensions(mcpPng);
      expect(Math.max(mcpDims.width, mcpDims.height)).toBeLessThanOrEqual(160);

      const inspected = await rpc("tools/call", {
        name: "inspect_file",
        arguments: { path: SQLITE_SAMPLE },
      });
      const inspectText = ((inspected.result as { content: { text: string }[] }).content[0]).text;
      expect(JSON.parse(inspectText).pluginId).toBe("sqlite-database");

      const queried = await rpc("tools/call", {
        name: "query_file",
        arguments: { path: SQLITE_SAMPLE, sql: "SELECT name FROM users WHERE role = 'admin' ORDER BY id" },
      });
      const queryText = ((queried.result as { content: { text: string }[] }).content[0]).text;
      expect(queryText).toContain("Alice");

      const readRes = await rpc("tools/call", {
        name: "read_file",
        arguments: { path: SQLITE_SAMPLE, maxBytes: 2048 },
      });
      const readResult = readRes.result as { isError?: boolean; content: { text: string }[] };
      expect(readResult.isError).toBeUndefined();
      expect(readResult.content[0].text).toContain("login");
      expect(readResult.content[0].text).toContain('"pluginId":"sqlite-database"');

      // Missing sql must fail upfront with invalid-argument.
      const missingSql = await rpc("tools/call", {
        name: "query_file",
        arguments: { path: SQLITE_SAMPLE },
      });
      const missingSqlResult = missingSql.result as { isError?: boolean; content: { text: string }[] };
      expect(missingSqlResult.isError).toBe(true);
      expect(missingSqlResult.content[0].text).toContain("invalid-argument");

      // Valid non-object JSON (null) must return -32600 without crashing the server.
      child.stdin.write("null\n");
      const pingAfterNull = await rpc("ping", {});
      expect(pingAfterNull.result).toEqual({});
      expect(errorResponses.some((msg) => (msg.error as { code?: number } | undefined)?.code === -32600)).toBe(true);

      // Path outside allowedDir & cwd must return access-denied.
      const denied = await rpc("tools/call", {
        name: "inspect_file",
        arguments: { path: PLIST_SAMPLE },
      });
      const deniedResult = denied.result as { isError?: boolean; content: { text: string }[] };
      expect(deniedResult.isError).toBe(true);
      expect(deniedResult.content[0].text).toContain("access-denied");

      // cwd must NOT be implicitly allowed when --allow-dir is given: a file inside
      // the process working directory but outside every --allow-dir root stays denied.
      const cwdCopy = join(tempDir, "cwd-only.plist");
      await copyFile(PLIST_SAMPLE, cwdCopy);
      const cwdDenied = await rpc("tools/call", {
        name: "inspect_file",
        arguments: { path: cwdCopy },
      });
      const cwdDeniedResult = cwdDenied.result as { isError?: boolean; content: { text: string }[] };
      expect(cwdDeniedResult.isError).toBe(true);
      expect(cwdDeniedResult.content[0].text).toContain("access-denied");
    } finally {
      child.kill();
    }
  });

  it("handles SIGTERM gracefully in MCP subprocess and removes signal listeners on normal exit", async () => {
    const child = spawn(process.execPath, [CLI_ENTRY, "mcp"], {
      cwd: tempDir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    try {
      const initDone = new Promise<void>((resolveInit, rejectInit) => {
        const timer = setTimeout(() => rejectInit(new Error("MCP initialize timeout")), 15_000);
        child.stdout.setEncoding("utf8");
        child.stdout.once("data", () => {
          clearTimeout(timer);
          resolveInit();
        });
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } })}\n`,
      );
      await initDone;

      const exitInfo = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, rejectExit) => {
        const timer = setTimeout(() => rejectExit(new Error("MCP SIGTERM exit timeout")), 10_000);
        child.once("exit", (code, signal) => {
          clearTimeout(timer);
          resolveExit({ code, signal });
        });
      });
      child.kill("SIGTERM");
      const exited = await exitInfo;
      expect(exited.code).toBe(143);
      expect(exited.signal).toBeNull();
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }

    // In-process normal exits must not leak SIGINT / SIGTERM listeners.
    const sigintBefore = process.listenerCount("SIGINT");
    const sigtermBefore = process.listenerCount("SIGTERM");

    const input = new PassThrough();
    const output = new PassThrough();
    input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    const mcpExit = await runMcpServer({ allowedRoots: [tempDir], input, output });
    expect(mcpExit).toBe(0);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);

    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const cliExit = await runCliInProcess(["inspect", PLIST_SAMPLE]);
      expect(cliExit).toBe(0);
    } finally {
      stdoutSpy.mockRestore();
    }
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
  });

  it("supports recursive --entry inspection, reading, SQL query, and MCP calls on nested archives without disk extraction", async () => {
    const createStoredZip = (entries: ReadonlyArray<{ readonly name: string; readonly data: Uint8Array }>): Uint8Array => {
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
    };

    const sqliteBytes = new Uint8Array(await readFile(SQLITE_SAMPLE));
    const plistBytes = new Uint8Array(await readFile(PLIST_SAMPLE));
    const innerZip = createStoredZip([{ name: "nested/app.plist", data: plistBytes }]);
    const outerZip = createStoredZip([
      { name: "db/sample.sqlite", data: sqliteBytes },
      { name: "bundles/inner.zip", data: innerZip },
    ]);
    const outerZipPath = join(tempDir, "bundle.zip");
    await writeFile(outerZipPath, outerZip);

    // 1. CLI: inspect & SQL query a SQLite DB directly inside a ZIP.
    const inspectDb = await runCli(["inspect", outerZipPath, "--entry", "db/sample.sqlite"]);
    expect(inspectDb.exitCode).toBe(0);
    expect(JSON.parse(inspectDb.stdout)).toMatchObject({
      pluginId: "sqlite-database",
      capabilities: expect.arrayContaining(["read", "query"]),
    });

    const queryDb = await runCli([
      "query",
      outerZipPath,
      "--entry",
      "entry:db/sample.sqlite",
      "--sql",
      "SELECT name FROM users WHERE role = 'admin' ORDER BY id",
    ]);
    expect(queryDb.exitCode).toBe(0);
    expect(queryDb.stdout).toContain("Alice");

    // 2. CLI: 2-level nested ZIP -> inner.zip -> nested/app.plist.
    const readNestedPlist = await runCli([
      "read",
      outerZipPath,
      "--entry",
      "bundles/inner.zip",
      "--entry",
      "nested/app.plist",
    ]);
    expect(readNestedPlist.exitCode).toBe(0);
    expect(readNestedPlist.stdout).toContain("com.example.demo");

    // 3. AgentService error guards: depth limit & unsupported container.
    const service = new AgentService({ allowedRoots: [tempDir], persistent: false });
    try {
      await expect(
        service.inspectFile(outerZipPath, { entries: ["a", "b", "c", "d", "e"] }),
      ).rejects.toMatchObject({ code: "resource-limit" });
      await expect(
        service.inspectFile(outerZipPath, { entries: ["db/sample.sqlite", "anything"] }),
      ).rejects.toMatchObject({ code: "unsupported-capability" });
    } finally {
      await service.dispose();
    }

    // 4. MCP: inspect_file & read_file with `entries` array.
    const input = new PassThrough();
    const output = new PassThrough();
    const responses: Record<string, unknown>[] = [];
    let buffer = "";
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
        idx = buffer.indexOf("\n");
      }
    });
    input.write(`${JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "inspect_file", arguments: { path: outerZipPath, entry: "db/sample.sqlite" } },
    })}\n`);
    input.write(`${JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "read_file",
        arguments: { path: outerZipPath, entries: ["bundles/inner.zip", "nested/app.plist"] },
      },
    })}\n`);
    input.end();

    const mcpExit = await runMcpServer({ allowedRoots: [tempDir], input, output });
    expect(mcpExit).toBe(0);
    expect(responses).toHaveLength(2);
    const mcpInspectText = ((responses[0].result as { content: { text: string }[] }).content[0]).text;
    expect(JSON.parse(mcpInspectText).pluginId).toBe("sqlite-database");
    const mcpReadText = ((responses[1].result as { content: { text: string }[] }).content[0]).text;
    expect(mcpReadText).toContain("com.example.demo");
  }, 30_000);

  it("emits structured read output with --json and lists formats and doctor diagnostics", async () => {
    const readJson = await runCli(["read", PLIST_SAMPLE, "--json"]);
    expect(readJson.exitCode).toBe(0);
    const readPayload = JSON.parse(readJson.stdout);
    expect(readPayload.pluginId).toBe("apple-plist");
    expect(readPayload.content).toContain("com.example.demo");
    expect(readPayload.truncated).toBe(false);

    const formats = await runCli(["formats", "--json"]);
    expect(formats.exitCode).toBe(0);
    const listings = JSON.parse(formats.stdout) as { id: string; extensions: string[] }[];
    const plist = listings.find((entry) => entry.id === "apple-plist");
    expect(plist?.extensions).toContain(".plist");

    const doctor = await runCli(["doctor", "--json"]);
    expect(doctor.exitCode).toBe(0);
    const report = JSON.parse(doctor.stdout);
    expect(typeof report.version).toBe("string");
    expect(typeof report.node).toBe("string");
    expect(typeof report.vendorCacheRoot).toBe("string");
    expect(report.pluginCount).toBeGreaterThan(0);
  }, 30_000);

  it("inspects and runs read-only SQL queries on CSV spreadsheets via CLI", async () => {
    const csvPath = join(tempDir, "orders.csv");
    await writeFile(
      csvPath,
      "id,region,amount\n1,APAC,120\n2,EMEA,45\n3,APAC,280\n",
      "utf8",
    );

    const inspected = await runCli(["inspect", csvPath]);
    expect(inspected.exitCode).toBe(0);
    const inspectJson = JSON.parse(inspected.stdout);
    expect(inspectJson.pluginId).toBe("excel-workbook");
    expect(inspectJson.capabilities).toContain("query");
    expect(inspectJson.metadata.sheets[0].columns).toEqual(["id", "region", "amount"]);

    const queried = await runCli([
      "query",
      csvPath,
      "--sql",
      'SELECT "region", SUM("amount") AS total FROM "Sheet1" WHERE "amount" >= 100 GROUP BY "region"',
      "--json",
    ]);
    expect(queried.exitCode).toBe(0);
    const queryJson = JSON.parse(queried.stdout);
    expect(queryJson.pluginId).toBe("excel-workbook");
    expect(queryJson.content).toContain("| APAC | 400 |");
    expect(queryJson.content).not.toContain("EMEA");
  }, 30_000);
});
