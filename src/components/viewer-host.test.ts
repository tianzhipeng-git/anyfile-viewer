import { describe, expect, it } from "vitest";
import { VIEWER_PROTOCOL_VERSION, ViewerError, type ViewerRegistryEntry } from "@anyfile/viewer-protocol";

import { pushNestedFrame, resolveHexFallbackReason, resolveViewerErrorMessage } from "./viewer-host";

const FALLBACK = "Could not open file.";
const OFFLINE = "Format is not cached for offline use.";

const hexEntry: ViewerRegistryEntry = {
  manifest: {
    protocolVersion: VIEWER_PROTOCOL_VERSION,
    id: "hex-viewer",
    name: { en: "Hex", "zh-CN": "十六进制" },
    formats: [{ name: { en: "Any", "zh-CN": "任意" }, extensions: ["*"] }],
    workspaceAccess: "none",
  },
};

const psdEntry: ViewerRegistryEntry = {
  manifest: {
    protocolVersion: VIEWER_PROTOCOL_VERSION,
    id: "photoshop-document",
    name: { en: "PSD", "zh-CN": "PSD" },
    formats: [{ name: { en: "PSD", "zh-CN": "PSD" }, extensions: [".psd"] }],
    workspaceAccess: "none",
  },
};

const workspaceOnlyEntry: ViewerRegistryEntry = {
  manifest: {
    protocolVersion: VIEWER_PROTOCOL_VERSION,
    id: "paired-viewer",
    name: { en: "Paired", "zh-CN": "配对" },
    formats: [{ name: { en: "Paired", "zh-CN": "配对" }, extensions: [".pair"] }],
    workspaceAccess: "required",
  },
};

const registrations = [psdEntry, workspaceOnlyEntry, hexEntry];

describe("resolveHexFallbackReason", () => {
  it("classifies unsupported extensions, probe rejections, probe errors, missing workspace, and manual hex switches", () => {
    expect(resolveHexFallbackReason("notes.xmind", registrations, [{ registration: hexEntry, supportLevel: 1 }], false))
      .toBe("unsupported-format");
    expect(resolveHexFallbackReason("broken.psd", registrations, [{ registration: hexEntry, supportLevel: 1 }], false))
      .toBe("probe-rejected");
    expect(resolveHexFallbackReason("broken.psd", registrations, [{ registration: hexEntry, supportLevel: 1 }], false, true))
      .toBe("probe-error");
    expect(resolveHexFallbackReason("clip.pair", registrations, [{ registration: hexEntry, supportLevel: 1 }], false))
      .toBe("workspace-required");
    expect(resolveHexFallbackReason("clip.pair", registrations, [{ registration: hexEntry, supportLevel: 1 }], true))
      .toBe("probe-rejected");
    expect(resolveHexFallbackReason(
      "ok.psd",
      registrations,
      [{ registration: psdEntry, supportLevel: 4 }, { registration: hexEntry, supportLevel: 1 }],
      false,
    )).toBe("user-selected");
  });
});

describe("resolveViewerErrorMessage", () => {
  it("maps uncached chunk and runtime failures to the offline notice when offline", () => {
    expect(resolveViewerErrorMessage(new TypeError("ChunkLoadError"), FALLBACK, OFFLINE, true).message)
      .toBe(OFFLINE);
    expect(resolveViewerErrorMessage(new ViewerError("open-failed", "Failed"), FALLBACK, OFFLINE, true).message)
      .toBe(OFFLINE);
    expect(resolveViewerErrorMessage(new ViewerError("unsupported-environment", "Runtime failed"), FALLBACK, OFFLINE, true).message)
      .toBe(OFFLINE);
    expect(resolveViewerErrorMessage(new ViewerError("runtime-unavailable", "Runtime fetch failed"), FALLBACK, OFFLINE, true).message)
      .toBe(OFFLINE);
  });

  it("preserves file-specific ViewerErrors even when offline", () => {
    expect(resolveViewerErrorMessage(new ViewerError("invalid-file", "Corrupt file"), FALLBACK, OFFLINE, true).message)
      .toBe("Corrupt file");
    expect(resolveViewerErrorMessage(new ViewerError("resource-limit", "File too large"), FALLBACK, OFFLINE, true).message)
      .toBe("File too large");
    expect(resolveViewerErrorMessage(new ViewerError("missing-related-file", "Missing sidecar"), FALLBACK, OFFLINE, true).message)
      .toBe("Missing sidecar");
  });

  it("preserves original error messages when online", () => {
    expect(resolveViewerErrorMessage(new ViewerError("unsupported-environment", "WebGL required"), FALLBACK, OFFLINE, false).message)
      .toBe("WebGL required");
    expect(resolveViewerErrorMessage(new Error("boom"), FALLBACK, OFFLINE, false).message)
      .toBe(FALLBACK);
  });
});

describe("pushNestedFrame", () => {
  it("pushes nested frames up to maxDepth and resets when rootFile changes", () => {
    const rootA = new File(["a"], "outer.zip");
    const rootB = new File(["b"], "other.zip");
    const inner = new File(["c"], "inner.zip");
    const leaf = new File(["d"], "report.pdf");

    const s1 = pushNestedFrame({ rootFile: rootA, frames: [] }, rootA, { file: inner, label: "inner.zip" }, 2);
    expect(s1.frames.map((f) => f.label)).toEqual(["inner.zip"]);

    const s2 = pushNestedFrame(s1, rootA, { file: leaf, label: "docs/report.pdf" }, 2);
    expect(s2.frames.map((f) => f.label)).toEqual(["inner.zip", "docs/report.pdf"]);

    const s3 = pushNestedFrame(s2, rootA, { file: leaf, label: "too-deep.txt" }, 2);
    expect(s3.frames).toHaveLength(2);

    const reset = pushNestedFrame(s2, rootB, { file: leaf, label: "fresh.pdf" }, 2);
    expect(reset.rootFile).toBe(rootB);
    expect(reset.frames.map((f) => f.label)).toEqual(["fresh.pdf"]);
  });
});
