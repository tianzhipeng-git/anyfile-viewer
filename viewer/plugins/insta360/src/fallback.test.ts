import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewerTestContext, type ViewerTestContext } from "@anyfile/viewer-test";
import { ViewerError } from "@anyfile/viewer-protocol";

const ffmpegMocks = vi.hoisted(() => ({ open: vi.fn() }));
const dualTrackMocks = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock("./ffmpeg-playback", () => ({ FfmpegPanoramaPlayback: { open: ffmpegMocks.open } }));
vi.mock("./dual-track-playback", () => ({ DualTrackPlayback: { open: dualTrackMocks.open } }));

import { insta360Viewer } from "./index";
import { MediaTimeoutError, waitForFirstFrame } from "./media-source";
import { modernInsvBytes, x3InsvBytes, x3LrvBytes } from "./test-fixtures";

const activeContexts: ViewerTestContext[] = [];

function testContext(file: File) {
  const result = createViewerTestContext(file);
  activeContexts.push(result);
  return result;
}

function fakeGl() {
  let id = 0;
  const object = () => ({ id: ++id });
  return {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TEXTURE_2D: 8,
    TEXTURE_MIN_FILTER: 9, TEXTURE_MAG_FILTER: 10, LINEAR: 11,
    TEXTURE_WRAP_S: 12, TEXTURE_WRAP_T: 13, CLAMP_TO_EDGE: 14,
    TEXTURE0: 15, TEXTURE1: 16, RGBA: 17, UNSIGNED_BYTE: 18,
    TRIANGLE_STRIP: 19, MAX_TEXTURE_SIZE: 20, NO_ERROR: 0, OUT_OF_MEMORY: 1285,
    createShader: vi.fn(object), shaderSource: vi.fn(), compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true), getShaderInfoLog: vi.fn(), deleteShader: vi.fn(),
    createProgram: vi.fn(object), attachShader: vi.fn(), linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true), getProgramInfoLog: vi.fn(), deleteProgram: vi.fn(),
    createBuffer: vi.fn(object), bindBuffer: vi.fn(), bufferData: vi.fn(), deleteBuffer: vi.fn(),
    createTexture: vi.fn(object), bindTexture: vi.fn(), texParameteri: vi.fn(), deleteTexture: vi.fn(),
    useProgram: vi.fn(), getAttribLocation: vi.fn(() => 0), enableVertexAttribArray: vi.fn(), vertexAttribPointer: vi.fn(),
    getUniformLocation: vi.fn((_program: unknown, name: string) => name), uniform1i: vi.fn(), uniform1f: vi.fn(),
    uniform2fv: vi.fn(), uniform4fv: vi.fn(), uniformMatrix3fv: vi.fn(), activeTexture: vi.fn(),
    texImage2D: vi.fn(), texSubImage2D: vi.fn(), getError: vi.fn(() => 0), getParameter: vi.fn(() => 4096),
    viewport: vi.fn(), drawArrays: vi.fn(),
  };
}

function memoryWorkspace(files: readonly File[]) {
  const byName = new Map(files.map((file) => [file.name, file]));
  return {
    async open(relativePath: string) { return byName.get(relativePath) ?? null; },
    async *list() {
      for (const file of files) yield { name: file.name, relativePath: file.name, kind: "file" as const };
    },
  };
}

beforeEach(() => {
  ffmpegMocks.open.mockReset().mockRejectedValue(new ViewerError("unsupported-environment", "Worker unavailable"));
  dualTrackMocks.open.mockReset();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:insta360");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeGl() as unknown as WebGLRenderingContext);
  Object.defineProperty(HTMLMediaElement.prototype, "error", { configurable: true, get: () => ({ code: 4 }) });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (this: HTMLMediaElement) {
    if (this.hasAttribute("src")) queueMicrotask(() => this.dispatchEvent(new Event("error")));
  });
});

afterEach(() => {
  for (const context of activeContexts.splice(0)) context.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Insta360 unsupported-environment fallbacks and timeouts", () => {
  it("falls back to FFmpeg SBS software playback when native <video> rejects an HEVC LRV", async () => {
    const dispose = vi.fn().mockResolvedValue(undefined);
    ffmpegMocks.open.mockResolvedValue({ dispose });
    const fixture = x3LrvBytes({ width: 1664, height: 832, codec: "hvc1" });
    const context = testContext(new File([fixture.bytes], "x4_proxy.lrv"));

    const controller = await insta360Viewer.open(context.context);
    expect(ffmpegMocks.open).toHaveBeenCalledWith(
      expect.any(File),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "zh-CN",
      expect.any(AbortSignal),
      "sbs",
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    await controller.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("shows degraded file details for SBS LRV when both native <video> and FFmpeg are unavailable", async () => {
    const fixture = x3LrvBytes({ width: 1664, height: 832, codec: "hvc1" });
    const context = testContext(new File([fixture.bytes], "x4_proxy.lrv"));

    const controller = await insta360Viewer.open(context.context);
    expect(ffmpegMocks.open).toHaveBeenCalledOnce();
    const panel = context.container.querySelector<HTMLElement>('[role="note"]');
    expect(panel?.textContent).toContain("当前浏览器无法解码此 360° 视频");
    expect(panel?.textContent).toContain("1664 × 832");
    expect(panel?.textContent).toContain("HEVC/H.265");
    expect(context.container.querySelector(".anyfile-insta360-viewer__controls")).toBeNull();
    expect(context.container.querySelector<HTMLButtonElement>('[aria-label="重置视角"]')?.disabled).toBe(true);
    await controller.dispose();
  });

  it("does not hide an SBS FFmpeg resource-limit failure behind the degraded panel", async () => {
    ffmpegMocks.open.mockRejectedValue(new ViewerError("resource-limit", "Budget exceeded"));
    const fixture = x3LrvBytes({ width: 1024, height: 512, codec: "hvc1" });
    const context = testContext(new File([fixture.bytes], "x3_proxy.lrv"));

    await expect(insta360Viewer.open(context.context)).rejects.toMatchObject({ code: "resource-limit" });
    expect(context.container.childElementCount).toBe(0);
  });

  it("skips FFmpeg and degrades cleanly for oversized SBS LRV above 1080p pixel budget", async () => {
    const fixture = x3LrvBytes({ width: 2048, height: 1024, codec: "hvc1" });
    const context = testContext(new File([fixture.bytes], "large_proxy.lrv"));

    const controller = await insta360Viewer.open(context.context);
    expect(ffmpegMocks.open).not.toHaveBeenCalled();
    expect(context.container.querySelector('[role="note"]')?.textContent).toContain("2048 × 1024");
    await controller.dispose();
  });

  it("degrades cleanly for non-3840 dual-track LRV without an embedded preview", async () => {
    dualTrackMocks.open.mockRejectedValue(new ViewerError("unsupported-environment", "WebCodecs unavailable"));
    const fixture = modernInsvBytes({ width: 1024, codec: "hvc1", includePreview: false });
    const context = testContext(new File([fixture.bytes], "dual_proxy.lrv"));

    const controller = await insta360Viewer.open(context.context);
    expect(ffmpegMocks.open).not.toHaveBeenCalled();
    const panel = context.container.querySelector('[role="note"]');
    expect(panel?.textContent).toContain("1024 × 1024 (每镜头)");
    expect(panel?.textContent).toContain("HEVC/H.265");
    await controller.dispose();
  });

  it("degrades cleanly for paired INSV files when native <video> cannot decode", async () => {
    const fixture = x3InsvBytes({ codec: "hvc1" });
    const front = new File([fixture.bytes], "VID_20230813_194503_00_713.insv");
    const back = new File([fixture.bytes], "VID_20230813_194503_10_713.insv");
    const context = testContext(front);

    const controller = await insta360Viewer.open({ ...context.context, workspace: memoryWorkspace([front, back]) });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(context.container.querySelector('[role="note"]')?.textContent).toContain("2880 × 2880 (每镜头)");
    await controller.dispose();
  });

  it("rejects waitForFirstFrame with MediaTimeoutError when a large video stalls", async () => {
    const video = document.createElement("video");
    await expect(waitForFirstFrame(video, new AbortController().signal, 20)).rejects.toBeInstanceOf(MediaTimeoutError);
  });

  it("maps a dual-track open timeout to a localized resource-limit error", async () => {
    dualTrackMocks.open.mockRejectedValue(new ViewerError("resource-limit", "Timed out opening the dual-track panorama video."));
    const fixture = modernInsvBytes({ width: 1024, codec: "hvc1", includePreview: false });
    const context = testContext(new File([fixture.bytes], "over_1gb.lrv"));

    await expect(insta360Viewer.open(context.context)).rejects.toMatchObject({
      code: "resource-limit",
      message: "加载此 360° 视频首帧超时，超大文件可能超出浏览器的解码处理能力。",
    });
    expect(context.container.childElementCount).toBe(0);
  });
});
