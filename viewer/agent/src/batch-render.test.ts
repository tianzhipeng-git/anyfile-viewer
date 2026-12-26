// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentService, expandRenderTargets, MAX_RENDER_BATCH_TARGETS } from "./agent-core";
import { buildBatchOutputFileName } from "./cli-main";
import { runMcpServer } from "./mcp";
import { readPngDimensions } from "./png";

const execFileAsync = promisify(execFile);
const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(AGENT_ROOT, "../..");
const CLI_ENTRY = resolve(AGENT_ROOT, "src/cli.ts");
const PSD_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples/sample_640×426.psd");
const DICOM_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/dicom/examples/synthetic-multiframe.dcm");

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

describe("Multi-target batch render (CLI, MCP, AgentService)", { timeout: 60_000 }, () => {
  let tempDir = "";

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-batch-render-"));
  });

  afterAll(async () => {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  it("sanitizes and zero-pads batch output filenames cleanly", () => {
    expect(buildBatchOutputFileName(0, 3, "page:1")).toBe("01-page_1.png");
    expect(buildBatchOutputFileName(9, 12, "page:10")).toBe("10-page_10.png");
    expect(buildBatchOutputFileName(0, 100, "top")).toBe("001-top.png");
    expect(buildBatchOutputFileName(1, 2, "../escape/secret")).toBe("02-escape_secret.png");
    expect(buildBatchOutputFileName(0, 2, "///")).toBe("01-target.png");
  });

  it("expands contiguous target ranges and leaves other ids untouched", () => {
    expect(expandRenderTargets(["page:1-3"])).toEqual(["page:1", "page:2", "page:3"]);
    expect(expandRenderTargets(["frame:2-2"])).toEqual(["frame:2"]);
    expect(expandRenderTargets(["composite", "sheet:2024", "top"])).toEqual(["composite", "sheet:2024", "top"]);
    expect(() => expandRenderTargets(["page:9007199254740992-9007199254740992"])).toThrow(/safe integers/i);
  });

  it("validates CLI batch render flags and writes multiple targets via --out-dir", async () => {
    // Rejects multiple --target without --out-dir.
    const missingOutDir = await runCli(["render", PSD_SAMPLE, "--target", "composite", "--target", "composite", "--out", join(tempDir, "one.png")]);
    expect(missingOutDir.exitCode).toBe(1);
    expect(JSON.parse(missingOutDir.stderr).code).toBe("invalid-argument");

    // Rejects --out combined with --out-dir.
    const bothOut = await runCli(["render", PSD_SAMPLE, "--target", "composite", "--out", join(tempDir, "one.png"), "--out-dir", join(tempDir, "dir")]);
    expect(bothOut.exitCode).toBe(1);
    expect(JSON.parse(bothOut.stderr).code).toBe("invalid-argument");

    // Rejects --out-dir without any --target.
    const noTarget = await runCli(["render", PSD_SAMPLE, "--out-dir", join(tempDir, "dir")]);
    expect(noTarget.exitCode).toBe(1);
    expect(JSON.parse(noTarget.stderr).code).toBe("invalid-argument");

    // Multi-target batch render into --out-dir (nested dir created automatically) without launching a browser.
    const outDir = join(tempDir, "psd-batch", "nested");
    const res = await runCli(
      ["render", PSD_SAMPLE, "--target", "composite", "--target", "composite", "--max-dim", "160", "--out-dir", outDir],
      { ANYFILE_BROWSER_PATH: "/nonexistent/browser-must-not-run" },
    );
    expect(res.exitCode).toBe(0);
    const summary = JSON.parse(res.stdout) as {
      pluginId: string;
      engine: string;
      outDir: string;
      results: Array<{ target: string; out: string; width: number; height: number; bytesWritten: number }>;
    };
    expect(summary.pluginId).toBe("photoshop-document");
    expect(summary.engine).toBe("node-pixel");
    expect(summary.outDir).toBe(resolve(outDir));
    expect(summary.results).toHaveLength(2);
    expect(summary.results[0].out).toBe(join(resolve(outDir), "01-composite.png"));
    expect(summary.results[1].out).toBe(join(resolve(outDir), "02-composite.png"));

    for (const item of summary.results) {
      const bytes = new Uint8Array(await readFile(item.out));
      const dims = readPngDimensions(bytes);
      expect(dims.width).toBe(item.width);
      expect(dims.height).toBe(item.height);
      expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(160);
    }
  });

  it("enforces AgentService.renderFileBatch target validation and batch limit", async () => {
    const service = new AgentService({
      allowedRoots: [resolve(REPO_ROOT, "viewer/plugins/photoshop/examples")],
      persistent: false,
    });
    try {
      await expect(service.renderFileBatch(PSD_SAMPLE, { targets: [] })).rejects.toMatchObject({
        code: "invalid-argument",
      });
      await expect(service.renderFileBatch(PSD_SAMPLE, { targets: [""] })).rejects.toMatchObject({
        code: "invalid-argument",
      });
      const tooMany = Array.from({ length: MAX_RENDER_BATCH_TARGETS + 1 }, (_, i) => `page:${i + 1}`);
      await expect(service.renderFileBatch(PSD_SAMPLE, { targets: tooMany })).rejects.toMatchObject({
        code: "resource-limit",
      });
      await expect(service.renderFileBatch(PSD_SAMPLE, { targets: ["page:5-3"] })).rejects.toMatchObject({
        code: "invalid-argument",
      });
      await expect(
        service.renderFileBatch(PSD_SAMPLE, { targets: [`page:1-${MAX_RENDER_BATCH_TARGETS + 1}`] }),
      ).rejects.toMatchObject({ code: "resource-limit" });
    } finally {
      await service.dispose();
    }
  });

  it("renders a contiguous --target range into numbered files without a browser", async () => {
    const outDir = join(tempDir, "dicom-range");
    const res = await runCli(
      ["render", DICOM_SAMPLE, "--target", "frame:1-3", "--max-dim", "96", "--out-dir", outDir],
      { ANYFILE_BROWSER_PATH: "/nonexistent/browser-must-not-run" },
    );
    expect(res.exitCode).toBe(0);
    const summary = JSON.parse(res.stdout) as {
      pluginId: string;
      engine: string;
      results: Array<{ target: string; out: string; width: number; height: number }>;
    };
    expect(summary.pluginId).toBe("dicom");
    expect(summary.engine).toBe("node-pixel");
    expect(summary.results.map((item) => item.target)).toEqual(["frame:1", "frame:2", "frame:3"]);
    expect(summary.results.map((item) => item.out)).toEqual([
      join(resolve(outDir), "01-frame_1.png"),
      join(resolve(outDir), "02-frame_2.png"),
      join(resolve(outDir), "03-frame_3.png"),
    ]);
    for (const item of summary.results) {
      const dims = readPngDimensions(new Uint8Array(await readFile(item.out)));
      expect(dims.width).toBe(item.width);
      expect(dims.height).toBe(item.height);
      expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(96);
    }

    const missingOutDir = await runCli(["render", DICOM_SAMPLE, "--target", "frame:1-2"]);
    expect(missingOutDir.exitCode).toBe(1);
    expect(JSON.parse(missingOutDir.stderr).code).toBe("invalid-argument");
  });

  it("supports MCP render_file with targets array and rejects conflicting target/targets", async () => {
    const allowedDir = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples");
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
      params: { name: "render_file", arguments: { path: PSD_SAMPLE, targets: ["composite", "composite"], maxDimension: 120 } },
    })}\n`);
    input.write(`${JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "render_file", arguments: { path: PSD_SAMPLE, target: "composite", targets: ["composite"] } },
    })}\n`);
    input.write(`${JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "render_file", arguments: { path: PSD_SAMPLE, targets: [] } },
    })}\n`);
    input.end();

    const exitCode = await runMcpServer({ allowedRoots: [allowedDir], input, output });
    expect(exitCode).toBe(0);
    expect(responses).toHaveLength(3);

    const batchRes = responses[0].result as {
      isError?: boolean;
      content: Array<{ type: "image"; data: string; mimeType: string } | { type: "text"; text: string }>;
    };
    expect(batchRes.isError).toBeUndefined();
    expect(batchRes.content).toHaveLength(3);
    expect(batchRes.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(batchRes.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    const summary = JSON.parse((batchRes.content[2] as { text: string }).text) as {
      pluginId: string;
      engine: string;
      results: Array<{ target: string; imageIndex: number; width: number; height: number }>;
    };
    expect(summary.pluginId).toBe("photoshop-document");
    expect(summary.engine).toBe("node-pixel");
    expect(summary.results).toHaveLength(2);
    expect(summary.results[0].imageIndex).toBe(0);
    expect(summary.results[1].imageIndex).toBe(1);

    const conflictRes = responses[1].result as { isError?: boolean; content: Array<{ text: string }> };
    expect(conflictRes.isError).toBe(true);
    expect(conflictRes.content[0].text).toContain("invalid-argument");

    const emptyRes = responses[2].result as { isError?: boolean; content: Array<{ text: string }> };
    expect(emptyRes.isError).toBe(true);
    expect(emptyRes.content[0].text).toContain("invalid-argument");
  });
});
