// @vitest-environment node
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestZip } from "@anyfile/viewer-test";
import { AgentService } from "./agent-core";
import { normalizeMaxBytes, trimInspectPayload, trimReadResult } from "./budget";
import { parseFlags } from "./cli-main";
import { DiskBinarySource } from "./disk-io";
import { createDiskWorkspaceReader, isWithinAllowedRoots, listAllowedDirectory, resolveAllowedFile } from "./security";

describe("@anyfile/agent core guards", () => {
  let rootDir = "";
  let outsideDir = "";

  beforeAll(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "anyfile-sec-root-"));
    outsideDir = await mkdtemp(join(tmpdir(), "anyfile-sec-out-"));
    await writeFile(join(rootDir, "ok.txt"), "hello world", "utf8");
    await writeFile(join(outsideDir, "secret.txt"), "top secret", "utf8");
    await symlink(join(outsideDir, "secret.txt"), join(rootDir, "escape.txt"));
  });

  afterAll(async () => {
    if (rootDir) await rm(rootDir, { recursive: true, force: true });
    if (outsideDir) await rm(outsideDir, { recursive: true, force: true });
  });

  it("handles root '/' in allowedRoots and blocks symlink escapes", async () => {
    expect(await isWithinAllowedRoots("/etc/hosts", ["/"])).toBe(true);
    await expect(resolveAllowedFile(join(rootDir, "escape.txt"), [rootDir])).rejects.toMatchObject({
      code: "access-denied",
    });

    const workspace = createDiskWorkspaceReader(rootDir);
    expect(await workspace.open("escape.txt")).toBeNull();
    // Listing a regular file path returns empty cleanly instead of throwing ENOTDIR.
    const listed: unknown[] = [];
    for await (const entry of workspace.list("ok.txt")) {
      listed.push(entry);
    }
    expect(listed).toEqual([]);
  });

  it("lists an allowed directory's immediate files while skipping symlink escapes and rejecting outside dirs", async () => {
    const { entries } = await listAllowedDirectory(rootDir, [rootDir]);
    const names = entries.map((entry) => entry.name);
    expect(names).toContain("ok.txt");
    // escape.txt is a symlink to a file outside the root; it must be filtered out.
    expect(names).not.toContain("escape.txt");
    expect(entries.find((entry) => entry.name === "ok.txt")).toMatchObject({ kind: "file", size: 11 });

    await expect(listAllowedDirectory(outsideDir, [rootDir])).rejects.toMatchObject({ code: "access-denied" });
    // Listing a file path (not a directory) is rejected.
    await expect(listAllowedDirectory(join(rootDir, "ok.txt"), [rootDir])).rejects.toMatchObject({
      code: "access-denied",
    });
  });

  it("paginates and filters list_directory results without flooding the caller", async () => {
    const dir = await mkdtemp(join(tmpdir(), "anyfile-list-"));
    try {
      for (let i = 0; i < 25; i += 1) {
        const name = i % 2 === 0 ? `report-${String(i).padStart(2, "0")}.pdf` : `note-${String(i).padStart(2, "0")}.txt`;
        await writeFile(join(dir, name), "x");
      }
      const service = new AgentService({ allowedRoots: [dir], persistent: false });
      try {
        const first = await service.listDirectory(dir, { limit: 10 });
        expect(first.total).toBe(25);
        expect(first.entries).toHaveLength(10);
        expect(first.truncated).toBe(true);
        expect(first.nextCursor).toBe("10");

        const second = await service.listDirectory(dir, { limit: 10, cursor: first.nextCursor });
        expect(second.entries).toHaveLength(10);
        expect(second.nextCursor).toBe("20");
        // Pages do not overlap.
        const firstNames = new Set(first.entries.map((entry) => entry.name));
        expect(second.entries.every((entry) => !firstNames.has(entry.name))).toBe(true);

        const last = await service.listDirectory(dir, { limit: 10, cursor: second.nextCursor });
        expect(last.entries).toHaveLength(5);
        expect(last.truncated).toBe(false);
        expect(last.nextCursor).toBeUndefined();

        const filtered = await service.listDirectory(dir, { filter: "REPORT", limit: 100 });
        expect(filtered.total).toBe(13);
        expect(filtered.entries.every((entry) => entry.name.toLowerCase().includes("report"))).toBe(true);
        expect(filtered.truncated).toBe(false);
      } finally {
        await service.dispose();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects post-close reads on DiskBinarySource instead of re-opening fd", async () => {
    const filePath = join(rootDir, "ok.txt");
    const source = new DiskBinarySource(filePath, 11);
    const first = await source.read(0, 5);
    expect(Buffer.from(first).toString("utf8")).toBe("hello");
    source.close();

    expect(() => source.readSync(0, new Uint8Array(5))).toThrow(/closed/i);
    await expect(source.read(0, 0)).rejects.toThrow(/closed/i);
  });

  it("enforces byte and line caps in budget helpers and caps oversized inspect metadata", () => {
    expect(normalizeMaxBytes(0.5)).toBe(1);
    expect(normalizeMaxBytes(-10)).toBe(48 * 1024);
    expect(normalizeMaxBytes(1024 * 1024)).toBe(256 * 1024);

    const manyLines = Array.from({ length: 100 }, (_, i) => `line-${i}`).join("\n");
    const lineCapped = trimReadResult(
      { content: manyLines, contentType: "text", truncated: false, nextCursor: "line:100" },
      48 * 1024,
      10,
    );
    expect(lineCapped.truncated).toBe(true);
    expect(lineCapped.content.split("\n")).toHaveLength(10);
    expect(lineCapped.nextCursor).toBeUndefined();

    const hugeMetadata = {
      blob: "x".repeat(20_000),
      extra: "y".repeat(20_000),
    };
    const trimmed = trimInspectPayload({ metadata: hugeMetadata, targets: [] }, 1024);
    expect(Buffer.byteLength(JSON.stringify(trimmed), "utf8")).toBeLessThanOrEqual(1024);
    expect(trimmed.targets).toEqual([]);
    expect(trimmed.targetsTruncated).toBeUndefined();
    expect(trimmed.metadata.metadataTruncated).toBe(true);
  });

  it("parses --sql values starting with --, supports -- end-of-options, and rejects missing flag values", () => {
    const parsed = parseFlags(["db.sqlite", "--sql", "-- comment\nSELECT 1", "--", "--weird-file.sqlite"]);
    expect(parsed.positionals).toEqual(["db.sqlite", "--weird-file.sqlite"]);
    expect(parsed.flags.get("sql")).toEqual(["-- comment\nSELECT 1"]);

    expect(() => parseFlags(["file.plist", "--out"])).toThrow(/Missing value for option: --out/);
    expect(resolve(rootDir)).toBeTruthy();
  });

  it("reports the embedded entry size when inspecting a nested file routed to a viewer without ./extract", async () => {
    const oraPath = resolve(__dirname, "../../plugins/ora-krita/examples/smallimage.ora");
    const oraBytes = new Uint8Array(await readFile(oraPath));
    const zipBytes = createTestZip([
      { name: "art/smallimage.ora", data: oraBytes },
      { name: "padding.txt", data: new TextEncoder().encode("x".repeat(4096)) },
    ]);
    const zipPath = join(rootDir, "bundle.zip");
    await writeFile(zipPath, zipBytes);

    const service = new AgentService({ allowedRoots: [rootDir], persistent: false });
    try {
      const inspected = await service.inspectFile(zipPath, { entries: ["art/smallimage.ora"] });
      expect(inspected.pluginId).toBe("ora-krita");
      expect(inspected.capabilities).toEqual([]);
      expect(inspected.metadata.sizeBytes).toBe(oraBytes.byteLength);
      expect(inspected.metadata.sizeBytes).not.toBe(zipBytes.byteLength);
      expect("targetSizeBytes" in inspected).toBe(false);
    } finally {
      await service.dispose();
    }
  });
});
