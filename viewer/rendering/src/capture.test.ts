import { describe, expect, it } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import {
  computeCaptureDimensions,
  parseIndexedCaptureTarget,
  validateCaptureOptions,
} from "./capture";

describe("viewer-rendering capture utilities", () => {
  it("parses 1-based indexed targets with configured prefixes and rejects invalid targets", () => {
    expect(parseIndexedCaptureTarget(undefined, 3, ["page", "section"], "Doc")).toBe(0);
    expect(parseIndexedCaptureTarget("  ", 3, ["page", "section"], "Doc")).toBe(0);
    expect(parseIndexedCaptureTarget("page:2", 3, ["page", "section"], "Doc")).toBe(1);
    expect(parseIndexedCaptureTarget("section:3", 3, ["page", "section"], "Doc")).toBe(2);
    expect(parseIndexedCaptureTarget("2", 3, ["page", "section"], "Doc")).toBe(1);

    for (const bad of ["page:0", "section:4", "slide:1", "abc", "-1", "page:1.5"]) {
      expect(() => parseIndexedCaptureTarget(bad, 3, ["page", "section"], "Doc")).toThrow(AgentError);
    }
    expect(() => parseIndexedCaptureTarget(undefined, 0, ["page"], "Doc")).toThrow(AgentError);
  });

  it("computes bounded capture dimensions respecting maxDimension and maxPixels", () => {
    expect(computeCaptureDimensions(1000, 500, 500)).toEqual({ width: 500, height: 250, scale: 0.5 });
    expect(computeCaptureDimensions(200, 100, 800)).toEqual({ width: 200, height: 100, scale: 1 });
    const capped = computeCaptureDimensions(8000, 8000, 8000, 1_000_000);
    expect(capped.width * capped.height).toBeLessThanOrEqual(1_000_000);
  });

  it("validates capture options for abort, disposal, and maxDimension", () => {
    const open = new AbortController();
    expect(() => validateCaptureOptions({ maxDimension: 400 }, open.signal, false, "Test")).not.toThrow();
    expect(() => validateCaptureOptions({ maxDimension: 0 }, open.signal, false, "Test")).toThrow(AgentError);
    expect(() => validateCaptureOptions({ maxDimension: Number.NaN }, open.signal, false, "Test")).toThrow(AgentError);
    expect(() => validateCaptureOptions({ maxDimension: 400 }, open.signal, true, "Test")).toThrow(ViewerError);

    const aborted = new AbortController();
    aborted.abort();
    expect(() => validateCaptureOptions({ maxDimension: 400, signal: aborted.signal }, open.signal, false, "Test")).toThrow(/Abort/i);
  });
});
