// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AgentError, ViewerError } from "@anyfile/viewer-protocol";
import { captureDesignPage } from "./capture";
import type { DesignDocument } from "./model";

const DOC: DesignDocument = {
  format: "figma",
  title: "UI Kit",
  version: "1",
  pages: [
    {
      id: "p1",
      name: "Page 1",
      artboards: [],
      rootNodes: [
        {
          id: "n1",
          name: "Card",
          kind: "rectangle",
          rawType: "RECTANGLE",
          visible: true,
          opacity: 1,
          bounds: { x: 0, y: 0, width: 200, height: 100 },
          absBounds: { x: 0, y: 0, width: 200, height: 100 },
          rotation: 0,
          cornerRadius: 0,
          clipsContent: false,
          fills: [],
          strokes: [],
          children: [],
        },
      ],
    },
    {
      id: "p2",
      name: "Page 2",
      artboards: [],
      rootNodes: [],
    },
  ],
  images: new Map(),
  fonts: [],
  stats: { pageCount: 2, artboardCount: 0, nodeCount: 1, textNodeCount: 0, imageCount: 0 },
};

describe("design-source captureImage", () => {
  it("captures pages by page:N, rejects invalid targets, and enforces dispose guard", async () => {
    const ctx2d = {
      save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(),
      fillRect: vi.fn(), strokeRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
      closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
      setTransform: vi.fn(), clearRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn(),
      fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, font: "", textBaseline: "top",
    };
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb, type) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }));
    });

    try {
      const open = new AbortController();
      const page1 = await captureDesignPage(DOC, new Map(), { maxDimension: 400 }, open.signal, () => false);
      expect(page1.type).toBe("image/png");
      const page2 = await captureDesignPage(DOC, new Map(), { target: "page:2", maxDimension: 400 }, open.signal, () => false);
      expect(page2.type).toBe("image/png");

      for (const bad of ["page:0", "page:3", "preview", "bogus"]) {
        const err = await captureDesignPage(DOC, new Map(), { target: bad, maxDimension: 400 }, open.signal, () => false).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AgentError);
        expect((err as AgentError).code).toBe("target-not-found");
      }

      await expect(
        captureDesignPage(DOC, new Map(), { maxDimension: 400 }, open.signal, () => true),
      ).rejects.toBeInstanceOf(ViewerError);
    } finally {
      getCtxSpy.mockRestore();
      toBlobSpy.mockRestore();
    }
  });
});
