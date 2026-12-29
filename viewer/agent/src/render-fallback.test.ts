// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AgentError } from "@anyfile/viewer-protocol";
import { AgentService } from "./agent-core";
import { ChromiumRenderer } from "./chromium-renderer";
import { encodePng } from "./png";

const REPO_ROOT = resolve(__dirname, "../../..");
const PSD_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/photoshop/examples/sample_640×426.psd");
const SQLITE_SAMPLE = resolve(REPO_ROOT, "viewer/plugins/sqlite/examples/sample.sqlite");
const FAKE_PNG = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) });

function invalidFile(pluginId: string): AgentError {
  return new AgentError("invalid-file", `Plugin "${pluginId}" does not recognize the bytes.`, { pluginId });
}

describe("Agent render candidate fallback", { timeout: 60_000 }, () => {
  let tempDir = "";
  let service: AgentService;

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "anyfile-render-fallback-"));
    service = new AgentService({ allowedRoots: [tempDir], persistent: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await service?.dispose();
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  });

  async function mislabeled(name: string, sample: string): Promise<string> {
    const path = join(tempDir, name);
    await writeFile(path, await readFile(sample));
    return path;
  }

  it("renderFile falls back from a Chromium candidate to a node-pixel candidate", async () => {
    const disguised = await mislabeled("psd-as-doc.docx", PSD_SAMPLE);
    const render = vi.spyOn(ChromiumRenderer.prototype, "render").mockRejectedValue(invalidFile("word-document"));

    const result = await service.renderFile(disguised, { target: "composite", maxDimension: 64 });
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]?.[0].pluginId).toBe("word-document");
    expect(result.pluginId).toBe("photoshop-document");
    expect(result.engine).toBe("node-pixel");
    expect(result.width).toBeGreaterThan(0);
  });

  it("renderFileBatch falls back from a Chromium candidate to a node-pixel candidate", async () => {
    const disguised = await mislabeled("psd-batch-as-doc.docx", PSD_SAMPLE);
    const renderBatch = vi.spyOn(ChromiumRenderer.prototype, "renderBatch").mockRejectedValue(invalidFile("word-document"));

    const batch = await service.renderFileBatch(disguised, { targets: ["composite"], maxDimension: 64 });
    expect(renderBatch).toHaveBeenCalledTimes(1);
    expect(renderBatch.mock.calls[0]?.[0].pluginId).toBe("word-document");
    expect(batch.pluginId).toBe("photoshop-document");
    expect(batch.engine).toBe("node-pixel");
    expect(batch.items[0]?.result?.pluginId).toBe("photoshop-document");
  });

  it("renderFile retries the next Chromium candidate after invalid-file", async () => {
    const disguised = await mislabeled("sqlite-as-doc.docx", SQLITE_SAMPLE);
    const render = vi.spyOn(ChromiumRenderer.prototype, "render")
      .mockRejectedValueOnce(invalidFile("word-document"))
      .mockResolvedValueOnce({ png: FAKE_PNG, width: 1, height: 1 });

    const result = await service.renderFile(disguised, { maxDimension: 64 });
    expect(render.mock.calls.map(([request]) => request.pluginId)).toEqual(["word-document", "sqlite-database"]);
    expect(result.pluginId).toBe("sqlite-database");
    expect(result.engine).toBe("chromium");
  });

  it("renderFileBatch retries the next Chromium candidate after invalid-file", async () => {
    const disguised = await mislabeled("sqlite-batch-as-doc.docx", SQLITE_SAMPLE);
    const renderBatch = vi.spyOn(ChromiumRenderer.prototype, "renderBatch")
      .mockRejectedValueOnce(invalidFile("word-document"))
      .mockResolvedValueOnce([{ target: "top", result: { png: FAKE_PNG, width: 1, height: 1 } }]);

    const batch = await service.renderFileBatch(disguised, { targets: ["top"], maxDimension: 64 });
    expect(renderBatch.mock.calls.map(([request]) => request.pluginId)).toEqual(["word-document", "sqlite-database"]);
    expect(batch.pluginId).toBe("sqlite-database");
    expect(batch.engine).toBe("chromium");
    expect(batch.items[0]?.result?.pluginId).toBe("sqlite-database");
  });

  it("preserves the primary candidate's invalid-file error when no fallback recognizes the bytes", async () => {
    const corrupt = join(tempDir, "corrupt.docx");
    await writeFile(corrupt, new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]));
    vi.spyOn(ChromiumRenderer.prototype, "render").mockRejectedValue(invalidFile("word-document"));

    await expect(service.renderFile(corrupt)).rejects.toMatchObject({
      code: "invalid-file",
      pluginId: "word-document",
    });
  });
});
