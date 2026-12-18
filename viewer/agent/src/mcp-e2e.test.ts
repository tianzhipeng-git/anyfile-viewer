// @vitest-environment node
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runCli as runCliInProcess } from "./cli-main";
import { runMcpServer } from "./mcp";
import { readPngDimensions } from "./png";
import {
  CLI_ENTRY,
  createStoredZip,
  PLIST_SAMPLE,
  PSD_SAMPLE,
  REPO_ROOT,
  runCli,
  SQLITE_SAMPLE,
  startMcpServer,
  toolText,
  type McpResponse,
} from "./e2e-harness";

// Spawning CLI subprocesses plus workers needs more than vitest's default 5 s under `pnpm check`.
describe("@anyfile/agent MCP end-to-end", { timeout: 60_000 }, () => {
  let tempDir = "";

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-agent-mcp-"));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("serves inspect_file, read_file, query_file, render_file over MCP stdio and enforces --allow-dir", async () => {
    const allowedDir = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples");
    const psdAllowedDir = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples");
    const { child, rpc, unsolicited } = startMcpServer(
      ["--allow-dir", allowedDir, "--allow-dir", psdAllowedDir],
      tempDir,
    );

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
      expect(JSON.parse(toolText(inspected)).pluginId).toBe("sqlite-database");

      const queried = await rpc("tools/call", {
        name: "query_file",
        arguments: { path: SQLITE_SAMPLE, sql: "SELECT name FROM users WHERE role = 'admin' ORDER BY id" },
      });
      expect(toolText(queried)).toContain("Alice");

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
      expect(unsolicited.some((msg) => (msg.error as { code?: number } | undefined)?.code === -32600)).toBe(true);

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

  it("reads nested archive entries through inspect_file and read_file over MCP", async () => {
    const innerZip = createStoredZip([{ name: "nested/app.plist", data: new Uint8Array(await readFile(PLIST_SAMPLE)) }]);
    const outerZipPath = join(tempDir, "bundle.zip");
    await writeFile(
      outerZipPath,
      createStoredZip([
        { name: "db/sample.sqlite", data: new Uint8Array(await readFile(SQLITE_SAMPLE)) },
        { name: "bundles/inner.zip", data: innerZip },
      ]),
    );

    const responses: McpResponse[] = [];
    const input = new PassThrough();
    const output = new PassThrough();
    let buffer = "";
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line) as McpResponse);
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
    expect(JSON.parse(toolText(responses[0])).pluginId).toBe("sqlite-database");
    expect(toolText(responses[1])).toContain("com.example.demo");
  }, 30_000);
});
