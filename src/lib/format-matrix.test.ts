import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { getFormatMatrix, getPluginCapabilitiesMap } from "./format-matrix";
import { publishedFormats, viewerManifests } from "@/content";

describe("format capability matrix", () => {
  it("discovers Web and Agent capabilities for all registered plugins", () => {
    const capabilities = getPluginCapabilitiesMap();
    expect(capabilities.size).toBeGreaterThanOrEqual(viewerManifests.length);
    for (const manifest of viewerManifests) {
      expect(capabilities.has(manifest.id), manifest.id).toBe(true);
    }

    expect(capabilities.get("sqlite-database")).toMatchObject({
      web: true,
      agentExtract: true,
      agentQuery: true,
    });
    expect(capabilities.get("duckdb-data")).toMatchObject({
      web: true,
      agentExtract: true,
      agentQuery: true,
    });
    expect(capabilities.get("photoshop-document")).toMatchObject({
      web: true,
      agentExtract: true,
      agentRender: "node",
    });
    expect(capabilities.get("hex-viewer")).toMatchObject({
      web: true,
      agentRender: "none",
    });
  });

  it("aggregates published formats and extra code extensions for both locales", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      const matrix = getFormatMatrix(locale);
      expect(matrix.rows.length).toBeGreaterThan(publishedFormats.length);
      expect(matrix.summary.totalFormats).toBe(matrix.rows.length);
      expect(matrix.summary.totalExtensions).toBeGreaterThanOrEqual(matrix.rows.length);
      expect(matrix.summary.agentExtractFormats).toBeGreaterThan(0);
      expect(matrix.summary.agentQueryFormats).toBeGreaterThan(0);
      expect(matrix.summary.agentNodeRenderFormats).toBeGreaterThan(0);

      const pdf = matrix.rows.find((row) => row.extension === "pdf");
      expect(pdf).toMatchObject({
        extension: "pdf",
        web: true,
        agentExtract: true,
        hasFormatPage: true,
      });

      const py = matrix.rows.find((row) => row.extension === "py");
      expect(py).toMatchObject({
        extension: "py",
        web: true,
        hasFormatPage: false,
      });
    }
  });

  it("keeps docs/format-matrix.md in sync with every registered plugin", () => {
    const markdown = readFileSync(join(process.cwd(), "docs/format-matrix.md"), "utf8");
    for (const manifest of viewerManifests) {
      expect(markdown, manifest.id).toContain(`\`${manifest.id}\``);
    }
  });
});
