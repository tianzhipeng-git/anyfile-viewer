import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureCadSceneImage } from "./capture";
import type { CadScene } from "./scene";

interface RecordedDraw {
  width: number;
  height: number;
  fills: number;
  fillRects: number;
  strokes: number;
  texts: Array<{ text: string; font: string }>;
  rotations: number[];
}

let captures: RecordedDraw[] = [];
let getContextSpy: ReturnType<typeof vi.spyOn>;
let toBlobSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  captures = [];
  getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind !== "2d") return null;
    const stats = {
      fills: 0,
      fillRects: 0,
      strokes: 0,
      texts: [] as Array<{ text: string; font: string }>,
      rotations: [] as number[],
    };
    (this as HTMLCanvasElement & { __stats?: typeof stats }).__stats = stats;
    let font = "12px sans-serif";
    const noop = () => {};
    return {
      strokeStyle: "#000000",
      fillStyle: "#ffffff",
      lineWidth: 1,
      lineCap: "round",
      lineJoin: "round",
      get font() {
        return font;
      },
      set font(value: string) {
        font = value;
      },
      textBaseline: "alphabetic",
      save: noop,
      restore: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      closePath: noop,
      fillRect: () => {
        stats.fillRects += 1;
      },
      fill: () => {
        stats.fills += 1;
      },
      stroke: () => {
        stats.strokes += 1;
      },
      translate: noop,
      rotate: (angle: number) => {
        stats.rotations.push(angle);
      },
      fillText: (text: string) => {
        stats.texts.push({ text, font });
      },
    } as unknown as CanvasRenderingContext2D;
  });

  toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb: BlobCallback,
    type?: string,
  ) {
    const stats = (this as HTMLCanvasElement & {
      __stats?: Omit<RecordedDraw, "width" | "height">;
    }).__stats ?? { fills: 0, fillRects: 0, strokes: 0, texts: [], rotations: [] };
    captures.push({ width: this.width, height: this.height, ...stats });
    cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: type ?? "image/png" }));
  });
});

afterEach(() => {
  getContextSpy.mockRestore();
  toBlobSpy.mockRestore();
});

describe("captureCadSceneImage", () => {
  it("handles empty-layer targets by falling back to scene bounds", async () => {
    const scene: CadScene = {
      primitives: [
        { kind: "line", layer: "0", color: "#000000", points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] },
      ],
      layers: { "0": true, EMPTY_LAYER: true },
      layerCount: 2,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 50, width: 100, height: 50 },
      entityCount: 1,
    };

    const blob = await captureCadSceneImage(scene, { target: "layer:EMPTY_LAYER", maxDimension: 400 });
    expect(blob.type).toBe("image/png");
    const draw = captures.at(-1)!;
    expect(draw.width).toBe(400);
    expect(draw.height).toBe(200);
    expect(draw.strokes).toBe(0);
    expect(draw.fillRects).toBe(1); // background fill only
  });

  it("handles degenerate 0-span bounds (point-only, horizontal line, vertical line)", async () => {
    const pointOnly: CadScene = {
      primitives: [{ kind: "point", layer: "0", color: "#ff0000", position: { x: 10, y: 20 } }],
      layers: { "0": true },
      layerCount: 1,
      bounds: { minX: 10, minY: 20, maxX: 10, maxY: 20, width: 0, height: 0 },
      entityCount: 1,
    };
    await captureCadSceneImage(pointOnly, { maxDimension: 200 });
    expect(captures.at(-1)!.width).toBe(200);
    expect(captures.at(-1)!.height).toBe(200);

    const horizontal: CadScene = {
      primitives: [{ kind: "line", layer: "0", color: "#000000", points: [{ x: 0, y: 5 }, { x: 100, y: 5 }] }],
      layers: { "0": true },
      layerCount: 1,
      bounds: { minX: 0, minY: 5, maxX: 100, maxY: 5, width: 100, height: 0 },
      entityCount: 1,
    };
    await captureCadSceneImage(horizontal, { maxDimension: 200 });
    expect(captures.at(-1)!.width).toBe(200);
    expect(captures.at(-1)!.height).toBeGreaterThan(0);

    const vertical: CadScene = {
      primitives: [{ kind: "line", layer: "0", color: "#000000", points: [{ x: 5, y: 0 }, { x: 5, y: 100 }] }],
      layers: { "0": true },
      layerCount: 1,
      bounds: { minX: 5, minY: 0, maxX: 5, maxY: 100, width: 0, height: 100 },
      entityCount: 1,
    };
    await captureCadSceneImage(vertical, { maxDimension: 200 });
    expect(captures.at(-1)!.height).toBe(200);
    expect(captures.at(-1)!.width).toBeGreaterThan(0);
  });

  it("renders solid, point, and text primitives and guards NaN text height", async () => {
    const scene: CadScene = {
      primitives: [
        {
          kind: "solid",
          layer: "0",
          color: "#00ff00",
          points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
        },
        { kind: "point", layer: "0", color: "#ffffff", position: { x: 5, y: 5 } },
        {
          kind: "text",
          layer: "0",
          color: "#0000ff",
          position: { x: 2, y: 8 },
          text: "Label",
          height: 2,
          rotation: 45,
        },
        {
          kind: "text",
          layer: "0",
          color: "#0000ff",
          position: { x: 3, y: 3 },
          text: "BadHeight",
          height: Number.NaN,
          rotation: 0,
        },
      ],
      layers: { "0": true },
      layerCount: 1,
      bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10, width: 10, height: 10 },
      entityCount: 4,
    };

    const blob = await captureCadSceneImage(scene, { maxDimension: 300 });
    expect(blob.type).toBe("image/png");
    const draw = captures.at(-1)!;
    expect(draw.fills).toBe(1);
    expect(draw.fillRects).toBe(2); // background + point marker
    expect(draw.rotations).toHaveLength(1);
    expect(draw.rotations[0]).toBeCloseTo((-45 * Math.PI) / 180);
    expect(draw.texts).toHaveLength(2);
    expect(draw.texts[0]!.text).toBe("Label");
    expect(draw.texts[1]!.text).toBe("BadHeight");
    expect(draw.texts[1]!.font).toBe("12px sans-serif");
  });

  it("enforces the 16M pixel cap for large maxDimension", async () => {
    const scene: CadScene = {
      primitives: [
        { kind: "line", layer: "0", color: "#000000", points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] },
      ],
      layers: { "0": true },
      layerCount: 1,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 },
      entityCount: 1,
    };

    await captureCadSceneImage(scene, { maxDimension: 10000 });
    const draw = captures.at(-1)!;
    expect(draw.width * draw.height).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(draw.width).toBe(4096);
    expect(draw.height).toBe(4096);
  });
});
