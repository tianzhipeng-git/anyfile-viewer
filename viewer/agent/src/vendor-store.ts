import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { assertVendorPath, defaultVendorRoots, getVendorCacheRoot, sha256Hex } from "@anyfile/runtime-assets/node";
import { AgentError } from "@anyfile/viewer-protocol";
import { loadDefaultVendorManifest, loadDefaultVendorManifestSizes } from "./vendor-manifest";

export const DEFAULT_VENDOR_UPSTREAM_URL = "https://assets.anyfile.top/vendor";
export const DEFAULT_VENDOR_FETCH_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_VENDOR_BYTES = 128 * 1024 * 1024;

export interface VendorAssetStoreOptions {
  readonly vendorRoots?: readonly string[];
  readonly vendorCacheRoot?: string;
  readonly vendorManifest?: Readonly<Record<string, string>>;
  readonly vendorManifestSizes?: Readonly<Record<string, number>>;
  readonly vendorUpstreamBaseUrl?: string;
  readonly fetchTimeoutMs?: number;
}

export interface EnsureVendorResult {
  readonly path: string;
  readonly bytes: number;
  readonly downloaded: boolean;
}

/**
 * Host-side `/vendor/<pkg>/<version>/*` resolver, SHA-256 verifier, and atomic on-demand cache.
 * Shared by `RenderAssetServer` (Chromium), `ExtractWorkerPool` (Node workers), and `anyfile cache add`.
 */
export class VendorAssetStore {
  readonly vendorRoots: readonly string[];
  readonly vendorCacheRoot: string;
  readonly vendorManifest: Readonly<Record<string, string>>;
  readonly vendorManifestSizes: Readonly<Record<string, number>>;
  readonly vendorUpstreamBaseUrl: string;
  readonly fetchTimeoutMs: number;
  private readonly inflightDownloads = new Map<string, Promise<Uint8Array>>();

  constructor(options: VendorAssetStoreOptions = {}) {
    this.vendorCacheRoot = options.vendorCacheRoot ?? getVendorCacheRoot();
    this.vendorRoots = options.vendorRoots ?? (options.vendorCacheRoot ? [this.vendorCacheRoot] : defaultVendorRoots());
    this.vendorManifest = options.vendorManifest ?? loadDefaultVendorManifest();
    this.vendorManifestSizes = options.vendorManifestSizes ?? (options.vendorManifest ? {} : loadDefaultVendorManifestSizes());
    const rawUpstream = options.vendorUpstreamBaseUrl ?? process.env.ANYFILE_VENDOR_UPSTREAM_URL ?? DEFAULT_VENDOR_UPSTREAM_URL;
    this.vendorUpstreamBaseUrl = rawUpstream.replace(/\/+$/, "");
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_VENDOR_FETCH_TIMEOUT_MS;
  }

  expectedSha(vendorPath: string): string | undefined {
    return this.vendorManifest[vendorPath]?.toLowerCase();
  }

  expectedBytes(vendorPath: string): number | undefined {
    const size = this.vendorManifestSizes[vendorPath];
    return typeof size === "number" && Number.isFinite(size) && size >= 0 ? size : undefined;
  }

  locateLocal(vendorPath: string, roots: readonly string[] = this.vendorRoots): string | null {
    const segments = assertVendorPath(vendorPath);
    for (const root of roots) {
      const candidate = join(root, ...segments);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // Not present under this root.
      }
    }
    return null;
  }

  async readVerifiedFile(filePath: string, vendorPath: string): Promise<Uint8Array> {
    const bytes = new Uint8Array(await readFile(filePath));
    const expectedSha = this.expectedSha(vendorPath);
    if (expectedSha && sha256Hex(bytes) !== expectedSha) {
      throw new AgentError("runtime-unavailable", `SHA-256 mismatch for /vendor/${vendorPath}`);
    }
    return bytes;
  }

  /**
   * Resolves a `/vendor/` asset from local roots (verifying SHA-256), or downloads & caches it
   * from upstream when listed in the manifest. Returns `null` if missing locally and unlisted/offline.
   */
  async readOrFetch(vendorPath: string): Promise<Uint8Array | null> {
    const segments = assertVendorPath(vendorPath);
    const localFile = this.locateLocal(vendorPath);
    if (localFile) {
      return this.readVerifiedFile(localFile, vendorPath);
    }

    const expectedSha = this.expectedSha(vendorPath);
    if (!expectedSha || !this.vendorUpstreamBaseUrl) {
      return null;
    }

    return this.fetchAndCache(vendorPath, segments, expectedSha);
  }

  /**
   * Ensures a `/vendor/` asset is available locally (either in `vendorRoots` or downloaded into `vendorCacheRoot`).
   * When `cacheOnly` is true (used by `cache add`), verifies presence specifically in `vendorCacheRoot`.
   */
  async ensureCached(vendorPath: string, options: { readonly cacheOnly?: boolean } = {}): Promise<EnsureVendorResult> {
    const segments = assertVendorPath(vendorPath);
    const expectedSha = this.expectedSha(vendorPath);
    const searchRoots = options.cacheOnly ? [this.vendorCacheRoot] : this.vendorRoots;
    const localFile = this.locateLocal(vendorPath, searchRoots);

    if (localFile) {
      const bytes = await readFile(localFile);
      const actualSha = sha256Hex(bytes);
      if (!expectedSha || actualSha === expectedSha) {
        return { path: vendorPath, bytes: bytes.byteLength, downloaded: false };
      }
      if (!options.cacheOnly) {
        throw new AgentError("runtime-unavailable", `SHA-256 mismatch for /vendor/${vendorPath}`);
      }
      // In cacheOnly (`cache add`) mode, fall through and overwrite a corrupted cache entry with a verified copy.
    }

    if (!expectedSha) {
      throw new AgentError("runtime-unavailable", `Runtime asset /vendor/${vendorPath} is not in the verified manifest.`);
    }
    if (!this.vendorUpstreamBaseUrl) {
      throw new AgentError("runtime-unavailable", `Runtime asset /vendor/${vendorPath} is unavailable offline.`);
    }

    const bytes = await this.fetchAndCache(vendorPath, segments, expectedSha);
    return { path: vendorPath, bytes: bytes.byteLength, downloaded: true };
  }

  private async readBoundedResponse(
    response: Response,
    vendorPath: string,
    maxBytes: number,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new AgentError(
          "runtime-unavailable",
          `Upstream vendor asset /vendor/${vendorPath} exceeds expected size (${contentLength} > ${maxBytes} bytes).`,
        );
      }
    }

    if (!response.body) {
      let buf: ArrayBuffer;
      try {
        buf = await response.arrayBuffer();
      } catch (error) {
        if (signal.aborted) {
          throw new AgentError("timeout", `Timed out fetching /vendor/${vendorPath} after ${this.fetchTimeoutMs}ms.`);
        }
        throw new AgentError(
          "runtime-unavailable",
          `Failed to read /vendor/${vendorPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (buf.byteLength > maxBytes) {
        throw new AgentError(
          "runtime-unavailable",
          `Upstream vendor asset /vendor/${vendorPath} exceeds expected size (${buf.byteLength} > ${maxBytes} bytes).`,
        );
      }
      return new Uint8Array(buf);
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new AgentError(
            "runtime-unavailable",
            `Upstream vendor asset /vendor/${vendorPath} exceeds expected size (>${maxBytes} bytes).`,
          );
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof AgentError) throw error;
      if (signal.aborted) {
        throw new AgentError("timeout", `Timed out fetching /vendor/${vendorPath} after ${this.fetchTimeoutMs}ms.`);
      }
      throw new AgentError(
        "runtime-unavailable",
        `Failed to read /vendor/${vendorPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      reader.releaseLock();
    }

    const result = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return result;
  }

  private fetchAndCache(
    vendorPath: string,
    segments: readonly string[],
    expectedSha: string,
  ): Promise<Uint8Array> {
    const existing = this.inflightDownloads.get(vendorPath);
    if (existing) return existing;

    const promise = (async () => {
      const upstreamUrl = `${this.vendorUpstreamBaseUrl}/${vendorPath}`;
      const maxBytes = this.expectedBytes(vendorPath) ?? DEFAULT_MAX_VENDOR_BYTES;
      const signal = AbortSignal.timeout(this.fetchTimeoutMs);
      let response: Response;
      try {
        response = await fetch(upstreamUrl, { signal });
      } catch (error) {
        if (signal.aborted) {
          throw new AgentError("timeout", `Timed out fetching /vendor/${vendorPath} after ${this.fetchTimeoutMs}ms.`);
        }
        throw new AgentError(
          "runtime-unavailable",
          `Failed to fetch /vendor/${vendorPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AgentError(
          "runtime-unavailable",
          `Upstream vendor fetch failed (${response.status}) for ${vendorPath}`,
        );
      }
      const bytes = await this.readBoundedResponse(response, vendorPath, maxBytes, signal);
      if (sha256Hex(bytes) !== expectedSha) {
        throw new AgentError(
          "runtime-unavailable",
          `SHA-256 verification failed for downloaded /vendor/${vendorPath}`,
        );
      }
      const dest = join(this.vendorCacheRoot, ...segments);
      await mkdir(dirname(dest), { recursive: true });
      const tmp = `${dest}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(tmp, bytes);
      await rename(tmp, dest);
      return bytes;
    })().finally(() => {
      this.inflightDownloads.delete(vendorPath);
    });

    this.inflightDownloads.set(vendorPath, promise);
    return promise;
  }
}
