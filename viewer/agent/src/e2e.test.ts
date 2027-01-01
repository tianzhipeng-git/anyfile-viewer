// @vitest-environment node
import { copyFile, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentService } from "./agent-core";
import { readPngDimensions } from "./png";
import {
  AUDIO_SAMPLE,
  CAD2D_SAMPLE,
  createStoredZip,
  GEOTIFF_SAMPLE,
  HDR_SAMPLE,
  IMAGE_SAMPLE,
  MKV_SUBTITLE_SAMPLE,
  PLIST_SAMPLE,
  PSD_SAMPLE,
  PST_SAMPLE,
  runCli,
  SAV_SAMPLE,
  SQLITE_SAMPLE,
} from "./e2e-harness";

// Each case spawns several CLI processes and workers; the default 5 s is too tight under `pnpm check`.
describe("@anyfile/agent CLI end-to-end", { timeout: 60_000 }, () => {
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
    expect(savInfo.capabilities).toContain("query");

    const readSav = await runCli(["read", SAV_SAMPLE, "--max-bytes", "2048"]);
    expect(readSav.exitCode).toBe(0);
    expect(readSav.stdout.length).toBeGreaterThan(0);

    const querySav = await runCli([
      "query",
      SAV_SAMPLE,
      "--sql",
      'SELECT "Species", COUNT(*) AS n FROM data GROUP BY "Species" ORDER BY "Species"',
    ]);
    expect(querySav.exitCode).toBe(0);
    expect(querySav.stdout).toContain("| 1 | 50 |");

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

  it("supports recursive --entry inspection and SQL query on nested archives without disk extraction", async () => {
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
    const listings = JSON.parse(formats.stdout) as {
      id: string;
      domain: string;
      extensions: string[];
      extract: boolean;
      sql: boolean;
      renderImage: boolean;
      openEntry: boolean;
      capabilities: string[];
      renderEngines: string[];
    }[];
    const plist = listings.find((entry) => entry.id === "apple-plist");
    expect(plist).toMatchObject({
      domain: "developer",
      extract: true,
      sql: false,
      renderImage: false,
      openEntry: false,
      capabilities: ["read"],
      renderEngines: ["chromium"],
    });
    expect(plist?.extensions).toContain(".plist");

    const sqlite = listings.find((entry) => entry.id === "sqlite-database");
    expect(sqlite).toMatchObject({
      domain: "developer",
      extract: true,
      sql: true,
      renderImage: false,
      capabilities: ["read", "query"],
    });

    const hdr = listings.find((entry) => entry.id === "hdr-image");
    expect(hdr).toMatchObject({
      domain: "images",
      extract: true,
      sql: false,
      renderImage: true,
      capabilities: ["read", "render"],
      renderEngines: ["node-pixel", "chromium"],
    });

    const plainFormats = await runCli(["formats"]);
    expect(plainFormats.exitCode).toBe(0);
    expect(plainFormats.stdout).toContain("sqlite-database\textract,sql,render:chromium\t");
    expect(plainFormats.stdout).not.toContain("..plist");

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
