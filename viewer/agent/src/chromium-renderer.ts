import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentError, type AgentErrorCode, type AgentFileError } from "@anyfile/viewer-protocol";
import { toAgentFileError } from "./budget";
import { launchHeadlessBrowser, type HeadlessBrowserHandle } from "./cdp-client";
import { normalizeMaxDimension, readPngDimensions } from "./png";
import { RenderAssetServer } from "./render-server";

export interface ChromiumRenderRequest {
  readonly pluginId: string;
  readonly filePath?: string;
  readonly fileBytes?: Uint8Array;
  readonly fileName?: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly workspaceRoot?: string;
  readonly target?: string;
  readonly maxDimension?: number;
  readonly timeoutMs?: number;
}

export interface ChromiumRenderResult {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly targetIgnored?: boolean;
}

export interface ChromiumRenderBatchRequest extends Omit<ChromiumRenderRequest, "target"> {
  readonly targets: readonly string[];
}

export interface ChromiumRenderBatchItem {
  readonly target: string;
  readonly result?: ChromiumRenderResult;
  readonly error?: AgentFileError;
}

interface OpenPageContext {
  readonly cdp: HeadlessBrowserHandle["cdp"];
  readonly sessionId: string;
  readonly openResult: HostOpenResult;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly maxDimension: number;
  readonly timeoutMs: number;
  readonly pluginId: string;
}

export interface ChromiumRendererOptions {
  readonly persistent?: boolean;
  readonly idleTimeoutMs?: number;
  readonly rendererHostDir?: string;
}

interface HostOpenResult {
  readonly outcome: "success" | "failure";
  readonly hasCaptureImage?: boolean;
  readonly code?: string;
  readonly message?: string;
}

interface HostCaptureResult {
  readonly ok: boolean;
  readonly base64?: string;
  readonly code?: string;
  readonly message?: string;
}

function defaultRendererHostDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "renderer-host"),
    resolve(here, "../dist/renderer-host"),
    resolve(here, "../renderer-host"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "index.html")) && existsSync(join(dir, "assets"))) return dir;
  }
  return candidates[1];
}

export function mapHostErrorCode(code: string | undefined, message: string | undefined): AgentErrorCode {
  if (message && /webgl/i.test(message)) return "runtime-unavailable";
  switch (code) {
    case "invalid-argument":
    case "invalid-file":
    case "missing-related-file":
    case "resource-limit":
    case "runtime-unavailable":
    case "target-not-found":
    case "encrypted-file":
    case "unsupported-capability":
    case "timeout":
      return code;
    case "unsupported-environment":
      return "runtime-unavailable";
    default:
      return "invalid-file";
  }
}

function isAllowedBrowserUrl(url: string, origin: string): boolean {
  return (
    url === "about:blank" ||
    url.startsWith(`${origin}/`) ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  );
}

/**
 * Manages a lazy headless Chromium instance + isolated `127.0.0.1` asset server for visual rendering.
 * In `persistent` (MCP) mode, reuses one browser process with per-request isolated contexts and idle shutdown.
 */
export class ChromiumRenderer {
  private readonly persistent: boolean;
  private readonly idleTimeoutMs: number;
  private readonly rendererHostDir: string;
  private server: RenderAssetServer | null = null;
  private browser: HeadlessBrowserHandle | null = null;
  private initPromise: Promise<{ readonly server: RenderAssetServer; readonly browser: HeadlessBrowserHandle }> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeRenders = 0;
  private disposed = false;
  private disposePromise: Promise<void> | null = null;

  constructor(options: ChromiumRendererOptions = {}) {
    this.persistent = options.persistent ?? false;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 5 * 60 * 1000;
    this.rendererHostDir = options.rendererHostDir ?? defaultRendererHostDir();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleShutdown(): void {
    this.clearIdleTimer();
    if (this.disposed || !this.persistent || this.activeRenders > 0) return;
    this.idleTimer = setTimeout(() => {
      void this.closeRuntime();
    }, this.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private async ensureRuntime(): Promise<{ readonly server: RenderAssetServer; readonly browser: HeadlessBrowserHandle }> {
    if (this.disposed) {
      throw new AgentError("runtime-unavailable", "ChromiumRenderer has been disposed.");
    }
    if (this.server && this.browser?.isAlive()) {
      return { server: this.server, browser: this.browser };
    }
    if (!this.initPromise) {
      this.initPromise = (async () => {
        if (!existsSync(join(this.rendererHostDir, "index.html"))) {
          throw new AgentError(
            "runtime-unavailable",
            `Renderer host static assets not found at ${this.rendererHostDir}. Run @anyfile/agent build first.`,
          );
        }
        if (!this.server) {
          const server = new RenderAssetServer({ rendererHostDir: this.rendererHostDir });
          await server.start();
          if (this.disposed) {
            await server.close();
            throw new AgentError("runtime-unavailable", "ChromiumRenderer has been disposed.");
          }
          this.server = server;
        }
        if (!this.browser || !this.browser.isAlive()) {
          await this.browser?.close();
          const browser = await launchHeadlessBrowser();
          if (this.disposed) {
            await browser.close();
            const server = this.server;
            this.server = null;
            await server?.close();
            throw new AgentError("runtime-unavailable", "ChromiumRenderer has been disposed.");
          }
          this.browser = browser;
        }
        return { server: this.server, browser: this.browser };
      })().finally(() => {
        this.initPromise = null;
      });
    }
    return this.initPromise;
  }

  private async captureViaPlugin(
    ctx: OpenPageContext,
    target: string | undefined,
  ): Promise<ChromiumRenderResult> {
    const captureEval = await ctx.cdp.send<{
      result?: { value?: HostCaptureResult };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(
      "Runtime.evaluate",
      {
        expression: `window.__ANYFILE_RENDER_HOST__.captureImage(${JSON.stringify({
          ...(target !== undefined ? { target } : {}),
          maxDimension: ctx.maxDimension,
        })})`,
        awaitPromise: true,
        returnByValue: true,
      },
      ctx.sessionId,
      ctx.timeoutMs,
    );
    const cap = captureEval.result?.value;
    if (!cap?.ok || !cap.base64) {
      const message =
        cap?.message ??
        captureEval.exceptionDetails?.exception?.description ??
        captureEval.exceptionDetails?.text ??
        "captureImage() failed.";
      throw new AgentError(mapHostErrorCode(cap?.code, message), message, { pluginId: ctx.pluginId });
    }
    const png = new Uint8Array(Buffer.from(cap.base64, "base64"));
    const { width, height } = readPngDimensions(png);
    return { png, width, height };
  }

  private async captureFallbackScreenshot(
    ctx: OpenPageContext,
    targetIgnored: boolean,
  ): Promise<ChromiumRenderResult> {
    const doc = await ctx.cdp.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 2 }, ctx.sessionId);
    const queried = await ctx.cdp.send<{ nodeId: number }>(
      "DOM.querySelector",
      { nodeId: doc.root.nodeId, selector: "#viewer-root" },
      ctx.sessionId,
    );
    let clip: { x: number; y: number; width: number; height: number; scale: number } | undefined;
    if (queried.nodeId) {
      const box = await ctx.cdp.send<{ model?: { content?: number[]; width?: number; height?: number } }>(
        "DOM.getBoxModel",
        { nodeId: queried.nodeId },
        ctx.sessionId,
      );
      const content = box.model?.content;
      const w = Math.max(1, Math.round(box.model?.width ?? ctx.viewportWidth));
      const h = Math.max(1, Math.round(box.model?.height ?? ctx.viewportHeight));
      const scale = Math.min(1, ctx.maxDimension / Math.max(w, h));
      if (content && content.length >= 2) {
        clip = { x: content[0], y: content[1], width: w, height: h, scale };
      }
    }

    const shot = await ctx.cdp.send<{ data: string }>(
      "Page.captureScreenshot",
      { format: "png", ...(clip ? { clip } : {}) },
      ctx.sessionId,
      ctx.timeoutMs,
    );
    const png = new Uint8Array(Buffer.from(shot.data, "base64"));
    const { width, height } = readPngDimensions(png);
    return {
      png,
      width,
      height,
      ...(targetIgnored ? { targetIgnored: true } : {}),
    };
  }

  private async withOpenPage<T>(
    req: Omit<ChromiumRenderRequest, "target">,
    run: (ctx: OpenPageContext) => Promise<T>,
  ): Promise<T> {
    this.clearIdleTimer();
    this.activeRenders += 1;
    const maxDimension = normalizeMaxDimension(req.maxDimension);
    const timeoutMs = req.timeoutMs ?? 30_000;

    let grant: ReturnType<RenderAssetServer["registerSession"]> | undefined;
    let browserContextId: string | undefined;
    let targetId: string | undefined;
    let sessionId: string | undefined;
    let offFetch: (() => void) | undefined;
    let browser: HeadlessBrowserHandle | undefined;

    try {
      const runtime = await this.ensureRuntime();
      browser = runtime.browser;
      const { server } = runtime;
      const { cdp } = browser;

      grant = server.registerSession({
        filePath: req.filePath,
        fileBytes: req.fileBytes,
        fileName: req.fileName,
        workspaceRoot: req.workspaceRoot,
      });

      const ctxRes = await cdp.send<{ browserContextId: string }>("Target.createBrowserContext", {
        disposeOnDetach: true,
      });
      browserContextId = ctxRes.browserContextId;

      const targetRes = await cdp.send<{ targetId: string }>("Target.createTarget", {
        url: "about:blank",
        browserContextId,
      });
      targetId = targetRes.targetId;

      const attachRes = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      sessionId = attachRes.sessionId;

      await cdp.send("Page.enable", undefined, sessionId);
      await cdp.send("Runtime.enable", undefined, sessionId);
      await cdp.send("DOM.enable", undefined, sessionId);
      await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);

      // Strict network isolation: block everything except 127.0.0.1 server, data:, and blob:.
      offFetch = cdp.on("Fetch.requestPaused", (params, eventSessionId) => {
        if (eventSessionId !== sessionId) return;
        const requestId = String(params.requestId ?? "");
        const request = params.request as { url?: string } | undefined;
        const url = request?.url ?? "";
        if (isAllowedBrowserUrl(url, server.origin)) {
          void cdp.send("Fetch.continueRequest", { requestId }, sessionId).catch(() => undefined);
        } else {
          void cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId).catch(() => undefined);
        }
      });

      const viewportWidth = Math.min(maxDimension, 1600);
      const viewportHeight = Math.min(maxDimension, 1200);
      await cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { width: viewportWidth, height: viewportHeight, deviceScaleFactor: 1, mobile: false },
        sessionId,
      );

      const hostErrors: string[] = [];
      const offException = cdp.on("Runtime.exceptionThrown", (params, eventSessionId) => {
        if (eventSessionId !== sessionId) return;
        const details = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
        const desc = details?.exception?.description ?? details?.text;
        if (desc) hostErrors.push(desc);
      });

      const hostUrl = `${server.origin}/renderer-host/index.html`;
      let navigatedToHost = false;
      let loadTimer: ReturnType<typeof setTimeout> | undefined;
      let offNav: (() => void) | undefined;
      let offLoad: (() => void) | undefined;
      try {
        const loadDone = new Promise<void>((resolveLoad, rejectLoad) => {
          loadTimer = setTimeout(() => {
            rejectLoad(new AgentError("timeout", "Timed out waiting for renderer-host to load."));
          }, timeoutMs);
          offNav = cdp.on("Page.frameNavigated", (params, eventSessionId) => {
            if (eventSessionId !== sessionId) return;
            const frame = params.frame as { url?: string; parentId?: string } | undefined;
            if (!frame?.parentId && frame?.url?.startsWith(server.origin)) {
              navigatedToHost = true;
            }
          });
          offLoad = cdp.on("Page.loadEventFired", (_params, eventSessionId) => {
            if (eventSessionId === sessionId && navigatedToHost) {
              resolveLoad();
            }
          });
        });
        // Prevent UnhandledPromiseRejection if Page.navigate fails before loadDone is awaited.
        loadDone.catch(() => undefined);
        await cdp.send("Page.navigate", { url: hostUrl }, sessionId, timeoutMs);
        await loadDone;
      } finally {
        if (loadTimer !== undefined) clearTimeout(loadTimer);
        offNav?.();
        offLoad?.();
        offException();
      }

      const openPayload = {
        pluginId: req.pluginId,
        fileUrl: `${server.origin}${grant.filePathUrl}`,
        fileName: req.fileName ?? (req.filePath ? basename(req.filePath) : "entry"),
        fileSize: req.size,
        fileLastModified: Math.round(req.mtimeMs),
        ...(grant.workspaceBaseUrl ? { workspaceBaseUrl: `${server.origin}${grant.workspaceBaseUrl}` } : {}),
        ...(grant.workspaceListUrl ? { workspaceListUrl: `${server.origin}${grant.workspaceListUrl}` } : {}),
      };

      const openEval = await cdp.send<{
        result?: { value?: HostOpenResult };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>(
        "Runtime.evaluate",
        {
          expression: `window.__ANYFILE_RENDER_HOST__ ? window.__ANYFILE_RENDER_HOST__.open(${JSON.stringify(openPayload)}) : { outcome: "failure", code: "runtime-unavailable", message: ${JSON.stringify(hostErrors[0] || "Renderer host bridge did not initialize.")} }`,
          awaitPromise: true,
          returnByValue: true,
        },
        sessionId,
        timeoutMs,
      );

      if (openEval.exceptionDetails) {
        const text =
          openEval.exceptionDetails.exception?.description ??
          openEval.exceptionDetails.text ??
          "Renderer host threw an exception.";
        throw new AgentError(mapHostErrorCode(undefined, text), text, { pluginId: req.pluginId });
      }
      const openResult = openEval.result?.value;
      if (!openResult || openResult.outcome !== "success") {
        throw new AgentError(
          mapHostErrorCode(openResult?.code, openResult?.message),
          openResult?.message ?? `Failed to render file with plugin "${req.pluginId}".`,
          { pluginId: req.pluginId },
        );
      }

      return await run({
        cdp,
        sessionId,
        openResult,
        viewportWidth,
        viewportHeight,
        maxDimension,
        timeoutMs,
        pluginId: req.pluginId,
      });
    } finally {
      offFetch?.();
      if (browser?.isAlive() && sessionId) {
        await browser.cdp
          .send("Runtime.evaluate", { expression: "window.__ANYFILE_RENDER_HOST__?.dispose?.()", awaitPromise: true }, sessionId, 3000)
          .catch(() => undefined);
      }
      if (browser?.isAlive() && targetId) {
        await browser.cdp.send("Target.closeTarget", { targetId }, undefined, 3000).catch(() => undefined);
      }
      if (browser?.isAlive() && browserContextId) {
        await browser.cdp.send("Target.disposeBrowserContext", { browserContextId }, undefined, 3000).catch(() => undefined);
      }
      grant?.revoke();
      this.activeRenders -= 1;
      if (!this.disposed) {
        if (!this.persistent) {
          if (this.activeRenders === 0) await this.closeRuntime();
        } else {
          this.scheduleIdleShutdown();
        }
      }
    }
  }

  async render(req: ChromiumRenderRequest): Promise<ChromiumRenderResult> {
    return this.withOpenPage(req, async (ctx) => {
      if (ctx.openResult.hasCaptureImage) {
        return this.captureViaPlugin(ctx, req.target);
      }
      return this.captureFallbackScreenshot(ctx, Boolean(req.target));
    });
  }

  /**
   * Renders multiple targets from the same file in a single browser launch and single plugin `open()` call,
   * capturing each target sequentially and recording per-target errors inline without aborting the batch.
   */
  async renderBatch(req: ChromiumRenderBatchRequest): Promise<readonly ChromiumRenderBatchItem[]> {
    if (req.targets.length === 0) {
      throw new AgentError("invalid-argument", "At least one target is required for batch rendering.");
    }
    return this.withOpenPage(req, async (ctx) => {
      if (!ctx.openResult.hasCaptureImage) {
        const fallback = await this.captureFallbackScreenshot(ctx, true);
        return req.targets.map((target) => ({ target, result: fallback }));
      }
      const items: ChromiumRenderBatchItem[] = [];
      for (const target of req.targets) {
        try {
          items.push({ target, result: await this.captureViaPlugin(ctx, target) });
        } catch (error) {
          items.push({ target, error: toAgentFileError(error) });
        }
      }
      return items;
    });
  }

  private async closeRuntime(): Promise<void> {
    this.clearIdleTimer();
    const inflight = this.initPromise;
    if (inflight) {
      await inflight.catch(() => undefined);
    }
    const browser = this.browser;
    const server = this.server;
    this.browser = null;
    this.server = null;
    await browser?.close();
    await server?.close();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.disposePromise ??= this.closeRuntime();
    await this.disposePromise;
  }
}
