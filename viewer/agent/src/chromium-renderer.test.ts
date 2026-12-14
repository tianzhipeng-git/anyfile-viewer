// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CdpClient, extraBrowserArgs, type CdpEventHandler, type HeadlessBrowserHandle } from "./cdp-client";
import { encodePng } from "./png";

const launchMock = vi.fn<() => Promise<HeadlessBrowserHandle>>();

vi.mock("./cdp-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./cdp-client")>();
  return {
    ...actual,
    launchHeadlessBrowser: (...args: []) => launchMock(...args),
  };
});

const { ChromiumRenderer, mapHostErrorCode } = await import("./chromium-renderer");

const tempDirs: string[] = [];

afterEach(async () => {
  launchMock.mockReset();
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class FakeWebSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readonly url: string;
  readyState = FakeWebSocket.OPEN;
  private readonly handlers = new Map<string, Set<(event: unknown) => void>>();
  sendImpl: (data: string) => void = () => undefined;

  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => this.emit("open", {}));
  }

  addEventListener(type: string, fn: (event: unknown) => void, options?: { once?: boolean }): void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    if (options?.once) {
      const wrapped = (event: unknown) => {
        set?.delete(wrapped);
        fn(event);
      };
      set.add(wrapped);
    } else {
      set.add(fn);
    }
  }

  emit(type: string, event: unknown): void {
    for (const fn of this.handlers.get(type) ?? []) fn(event);
  }

  send(data: string): void {
    this.sendImpl(data);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }
}

describe("extraBrowserArgs & mapHostErrorCode", () => {
  it("splits whitespace-separated Chromium flags cleanly", () => {
    expect(extraBrowserArgs(undefined)).toEqual([]);
    expect(extraBrowserArgs("   ")).toEqual([]);
    expect(extraBrowserArgs("--no-sandbox")).toEqual(["--no-sandbox"]);
    expect(extraBrowserArgs("  --no-sandbox\t--disable-gpu  --use-gl=swiftshader \n")).toEqual([
      "--no-sandbox",
      "--disable-gpu",
      "--use-gl=swiftshader",
    ]);
  });

  it("maps host error codes including invalid-argument and WebGL overrides", () => {
    expect(mapHostErrorCode("invalid-argument", "bad maxDimension")).toBe("invalid-argument");
    expect(mapHostErrorCode("target-not-found", "missing page")).toBe("target-not-found");
    expect(mapHostErrorCode("unsupported-environment", "missing api")).toBe("runtime-unavailable");
    expect(mapHostErrorCode("invalid-file", "WebGL context creation failed")).toBe("runtime-unavailable");
    expect(mapHostErrorCode("unknown-code", "something failed")).toBe("invalid-file");
    expect(mapHostErrorCode(undefined, undefined)).toBe("invalid-file");
  });
});

describe("CdpClient cleanup", () => {
  it("clears pending map and rejects cleanly when ws.send throws synchronously", async () => {
    const sockets: FakeWebSocket[] = [];
    class ThrowingWebSocket extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
        this.sendImpl = () => {
          throw new Error("socket broken");
        };
      }
    }
    vi.stubGlobal("WebSocket", ThrowingWebSocket);

    const client = await CdpClient.connect("ws://127.0.0.1:9222/devtools/browser/test");
    await expect(client.send("Page.enable", undefined, undefined, 60_000)).rejects.toMatchObject({
      code: "runtime-unavailable",
      message: expect.stringContaining("socket broken"),
    });
    expect((client as unknown as { pending: Map<number, unknown> }).pending.size).toBe(0);
    expect(sockets).toHaveLength(1);
    client.close();
  });

  it("fails all pending commands on close() and WebSocket close events", async () => {
    const sockets: FakeWebSocket[] = [];
    class IdleWebSocket extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
      }
    }
    vi.stubGlobal("WebSocket", IdleWebSocket);

    const client1 = await CdpClient.connect("ws://127.0.0.1:9222/devtools/browser/a");
    const pending1 = client1.send("Runtime.evaluate", undefined, undefined, 60_000);
    client1.close();
    await expect(pending1).rejects.toMatchObject({ code: "runtime-unavailable" });
    expect(client1.isOpen).toBe(false);

    const client2 = await CdpClient.connect("ws://127.0.0.1:9222/devtools/browser/b");
    const pending2 = client2.send("Runtime.evaluate", undefined, undefined, 60_000);
    sockets.at(-1)!.emit("close", {});
    await expect(pending2).rejects.toMatchObject({ code: "runtime-unavailable" });
    expect(client2.isOpen).toBe(false);
  });
});

describe("ChromiumRenderer concurrent init & capture exception handling", () => {
  async function createHostDir(): Promise<{ hostDir: string; sampleFile: string }> {
    const dir = await mkdtemp(join(tmpdir(), "anyfile-renderer-unit-"));
    tempDirs.push(dir);
    await writeFile(join(dir, "index.html"), "<!doctype html><div id='viewer-root'></div>", "utf8");
    const sampleFile = join(dir, "sample.bin");
    await writeFile(sampleFile, new Uint8Array([1, 2, 3, 4]));
    return { hostDir: dir, sampleFile };
  }

  function createFakeBrowser(
    captureMode: "ok" | "exception" | "navigate-error" | "no-capture" | "partial-target-fail" = "ok",
  ) {
    const listeners = new Map<string, Set<CdpEventHandler>>();
    const emit = (method: string, params: Record<string, unknown>, sessionId?: string) => {
      for (const fn of listeners.get(method) ?? []) fn(params, sessionId);
    };

    const samplePngBase64 = Buffer.from(
      encodePng({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }),
    ).toString("base64");

    let seq = 0;
    let alive = true;
    let openCalls = 0;
    let screenshotCalls = 0;
    const capturedTargets: Array<string | undefined> = [];
    const closeSpy = vi.fn(async () => {
      alive = false;
    });

    const fakeCdp = {
      get isOpen() {
        return alive;
      },
      on(method: string, handler: CdpEventHandler) {
        let set = listeners.get(method);
        if (!set) {
          set = new Set();
          listeners.set(method, set);
        }
        set.add(handler);
        return () => set?.delete(handler);
      },
      async send(method: string, params?: Record<string, unknown>, sessionId?: string) {
        seq += 1;
        switch (method) {
          case "Target.createBrowserContext":
            return { browserContextId: `ctx-${seq}` };
          case "Target.createTarget":
            return { targetId: `target-${seq}` };
          case "Target.attachToTarget":
            return { sessionId: `sess-${seq}` };
          case "Page.navigate": {
            if (captureMode === "navigate-error") {
              throw new Error("Navigation failed: net::ERR_FAILED");
            }
            const url = String(params?.url ?? "");
            queueMicrotask(() => {
              emit("Page.frameNavigated", { frame: { url } }, sessionId);
              emit("Page.loadEventFired", {}, sessionId);
            });
            return {};
          }
          case "DOM.getDocument":
            return { root: { nodeId: 1 } };
          case "DOM.querySelector":
            return { nodeId: 2 };
          case "DOM.getBoxModel":
            return { model: { content: [0, 0], width: 2, height: 2 } };
          case "Page.captureScreenshot": {
            screenshotCalls += 1;
            return { data: samplePngBase64 };
          }
          case "Runtime.evaluate": {
            const expr = String(params?.expression ?? "");
            if (expr.includes(".open(")) {
              openCalls += 1;
              return {
                result: {
                  value: { outcome: "success", hasCaptureImage: captureMode !== "no-capture" },
                },
              };
            }
            if (expr.includes(".captureImage(")) {
              const match = /\.captureImage\((\{.*\})\)/.exec(expr);
              const parsed = match ? (JSON.parse(match[1]) as { target?: string }) : {};
              capturedTargets.push(parsed.target);
              if (captureMode === "exception") {
                return {
                  exceptionDetails: {
                    text: "Uncaught (in promise)",
                    exception: { description: "Error: WebGL context lost during capture" },
                  },
                };
              }
              if (captureMode === "partial-target-fail" && parsed.target === "page:99") {
                return {
                  result: {
                    value: { ok: false, code: "target-not-found", message: "Page 99 does not exist." },
                  },
                };
              }
              return { result: { value: { ok: true, base64: samplePngBase64 } } };
            }
            return {};
          }
          default:
            return {};
        }
      },
      close() {
        alive = false;
      },
    };

    return {
      handle: {
        cdp: fakeCdp as unknown as CdpClient,
        isAlive: () => alive,
        close: closeSpy,
      } satisfies HeadlessBrowserHandle,
      closeSpy,
      getOpenCalls: () => openCalls,
      getScreenshotCalls: () => screenshotCalls,
      capturedTargets,
      listenerCount(method: string) {
        return listeners.get(method)?.size ?? 0;
      },
    };
  }

  it("deduplicates concurrent ensureRuntime() calls so only one browser is launched", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle } = createFakeBrowser("ok");

    launchMock.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return handle;
    });

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: true });
    try {
      const [first, second] = await Promise.all([
        renderer.render({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000 }),
        renderer.render({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000 }),
      ]);
      expect(launchMock).toHaveBeenCalledTimes(1);
      expect(first.width).toBe(2);
      expect(second.width).toBe(2);
    } finally {
      await renderer.dispose();
    }
  });

  it("propagates captureEval.exceptionDetails.exception.description and maps WebGL errors", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle } = createFakeBrowser("exception");
    launchMock.mockResolvedValueOnce(handle);

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: false });
    await expect(
      renderer.render({ pluginId: "ifc", filePath: sampleFile, size: 4, mtimeMs: 1000 }),
    ).rejects.toMatchObject({
      code: "runtime-unavailable",
      message: expect.stringContaining("WebGL context lost during capture"),
    });
  });

  it("cleans up CDP listeners and timers without unhandled rejection when Page.navigate fails", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle, listenerCount } = createFakeBrowser("navigate-error");
    launchMock.mockResolvedValueOnce(handle);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: true });
    try {
      await expect(
        renderer.render({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000, timeoutMs: 80 }),
      ).rejects.toThrow("Navigation failed");

      expect(listenerCount("Runtime.exceptionThrown")).toBe(0);
      expect(listenerCount("Page.frameNavigated")).toBe(0);
      expect(listenerCount("Page.loadEventFired")).toBe(0);
      expect(listenerCount("Fetch.requestPaused")).toBe(0);

      // Wait past timeoutMs to ensure no orphaned loadDone timer rejects unhandled.
      await new Promise((resolve) => setTimeout(resolve, 140));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await renderer.dispose();
    }
  });

  it("closes in-flight browser/server when dispose() races with ensureRuntime() and prevents restart", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle, closeSpy } = createFakeBrowser("ok");

    let resolveLaunch!: (browser: HeadlessBrowserHandle) => void;
    launchMock.mockImplementationOnce(
      () =>
        new Promise<HeadlessBrowserHandle>((resolve) => {
          resolveLaunch = resolve;
        }),
    );

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: true });
    const renderPromise = renderer.render({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000 });

    // Wait until launchHeadlessBrowser() has been invoked, then call dispose() mid-init.
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    const disposePromise = renderer.dispose();

    resolveLaunch(handle);
    await expect(renderPromise).rejects.toMatchObject({ code: "runtime-unavailable" });
    await disposePromise;
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Subsequent render attempts after dispose() must fail immediately without launching again.
    await expect(
      renderer.render({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000 }),
    ).rejects.toMatchObject({ code: "runtime-unavailable" });
    expect(launchMock).toHaveBeenCalledTimes(1);
  });

  it("reuses a single browser launch and plugin open() across multiple targets in renderBatch()", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle, closeSpy, getOpenCalls, capturedTargets } = createFakeBrowser("partial-target-fail");
    launchMock.mockResolvedValueOnce(handle);

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: false });
    const items = await renderer.renderBatch({
      pluginId: "ofd-reader",
      filePath: sampleFile,
      size: 4,
      mtimeMs: 1000,
      targets: ["page:1", "page:99", "page:2"],
    });

    expect(launchMock).toHaveBeenCalledTimes(1);
    expect(getOpenCalls()).toBe(1);
    expect(capturedTargets).toEqual(["page:1", "page:99", "page:2"]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ target: "page:1", result: { width: 2, height: 2 } });
    expect(items[1]).toMatchObject({ target: "page:99", error: { code: "target-not-found" } });
    expect(items[2]).toMatchObject({ target: "page:2", result: { width: 2, height: 2 } });
  });

  it("takes one fallback screenshot for plugins without captureImage and marks targetIgnored in renderBatch()", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const { handle, getOpenCalls, getScreenshotCalls } = createFakeBrowser("no-capture");
    launchMock.mockResolvedValueOnce(handle);

    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: false });
    const items = await renderer.renderBatch({
      pluginId: "apple-plist",
      filePath: sampleFile,
      size: 4,
      mtimeMs: 1000,
      targets: ["a", "b"],
    });

    expect(launchMock).toHaveBeenCalledTimes(1);
    expect(getOpenCalls()).toBe(1);
    expect(getScreenshotCalls()).toBe(1);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ target: "a", result: { width: 2, height: 2, targetIgnored: true } });
    expect(items[1]).toMatchObject({ target: "b", result: { width: 2, height: 2, targetIgnored: true } });
  });

  it("rejects empty targets in renderBatch() before launching Chromium", async () => {
    const { hostDir, sampleFile } = await createHostDir();
    const renderer = new ChromiumRenderer({ rendererHostDir: hostDir, persistent: false });
    await expect(
      renderer.renderBatch({ pluginId: "ofd-reader", filePath: sampleFile, size: 4, mtimeMs: 1000, targets: [] }),
    ).rejects.toMatchObject({ code: "invalid-argument" });
    expect(launchMock).not.toHaveBeenCalled();
  });
});
