// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { captureMppTarget, resolveMppCaptureTarget } from "./capture";
import type { ProjectDocument } from "./types";

const PROJECT: ProjectDocument = {
  name: "Launch Plan",
  tasks: [
    {
      id: 1,
      uid: 1,
      wbs: "1",
      name: "Kickoff",
      level: 1,
      summary: false,
      milestone: false,
      inactive: false,
      start: "2026-01-01T08:00:00",
      finish: "2026-01-03T17:00:00",
      baselineStart: null,
      baselineFinish: null,
      duration: { amount: 2, unit: "d" },
      complete: 50,
      predecessors: [],
      resources: ["Alice"],
      notes: "",
    },
  ],
  resources: [
    { id: 1, name: "Alice", group: "Eng", type: "Work", maxUnits: 100, notes: "" },
  ],
};

describe("Microsoft Project captureImage", () => {
  it("resolves tasks, resources, assignments, and rejects unknown targets", () => {
    expect(resolveMppCaptureTarget(PROJECT, undefined)).toBe("tasks");
    expect(resolveMppCaptureTarget(PROJECT, "tasks")).toBe("tasks");
    expect(resolveMppCaptureTarget(PROJECT, "resources")).toBe("resources");
    expect(resolveMppCaptureTarget(PROJECT, "assignments")).toBe("assignments");
    expect(() => resolveMppCaptureTarget(PROJECT, "gantt")).toThrow(AgentError);
  });

  it("captures tasks, resources, and assignments to PNG", async () => {
    const ctx2d = { fillStyle: "", font: "", fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });

    try {
      const open = new AbortController();
      for (const target of [undefined, "tasks", "resources", "assignments"]) {
        const blob = await captureMppTarget("plan.mpp", PROJECT, "en", { target, maxDimension: 512 }, open.signal, () => false);
        expect(blob.type).toBe("image/png");
      }
      await expect(
        captureMppTarget("plan.mpp", PROJECT, "en", { target: "tasks", maxDimension: 512 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
