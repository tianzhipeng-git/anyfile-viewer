// @vitest-environment node
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createSessionExtractor,
  type ExtractContext,
  type ExtractorSession,
} from "@anyfile/viewer-protocol";
import { AgentService } from "./agent-core";
import { MemoryBinarySource } from "./disk-io";
import { searchExtractor } from "./search";
import { ExtractorSessionCache, type SessionCacheKey, type SessionTarget } from "./worker-session-cache";

function makeTarget(name = "sample.bin") {
  const closed = vi.fn();
  const bytes = new Uint8Array([1, 2, 3]);
  const target: SessionTarget = {
    file: new File([bytes], name),
    source: new MemoryBinarySource(name, bytes),
    close: closed,
  };
  return { target, closed };
}

function makeSession() {
  const disposed = vi.fn();
  const session: ExtractorSession = {
    inspect: vi.fn(async () => ({ metadata: {}, targets: [] })),
    read: vi.fn(async () => ({ content: "ok", contentType: "markdown" as const, truncated: false })),
    dispose: disposed,
  };
  return { session, disposed };
}

function makeKey(overrides: Partial<SessionCacheKey> = {}): SessionCacheKey {
  return {
    pluginId: "test-plugin",
    filePath: "/tmp/demo.bin",
    size: 100,
    mtimeMs: 1000,
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("ExtractorSessionCache", () => {
  it("reuses the same session and skips reopening target on cache hit", async () => {
    let now = 10_000;
    const cache = new ExtractorSessionCache({ maxEntries: 4, ttlMs: 30_000, now: () => now });
    const { target, closed } = makeTarget();
    const { session, disposed } = makeSession();
    const openTarget = vi.fn(() => target);
    const openSession = vi.fn(async () => session);

    const lease1 = await cache.acquire(makeKey(), openTarget, openSession);
    expect(lease1.session).toBe(session);
    lease1.release();

    now += 5_000;
    const lease2 = await cache.acquire(makeKey(), openTarget, openSession);
    expect(lease2.session).toBe(session);
    lease2.release();

    expect(openTarget).toHaveBeenCalledTimes(1);
    expect(openSession).toHaveBeenCalledTimes(1);
    expect(disposed).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();

    cache.clear();
    await flushMicrotasks();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("evicts and disposes stale session when file size or mtime changes", async () => {
    const cache = new ExtractorSessionCache({ maxEntries: 4, ttlMs: 30_000 });
    const firstTarget = makeTarget("a.bin");
    const firstSession = makeSession();
    const secondTarget = makeTarget("a.bin");
    const secondSession = makeSession();

    const lease1 = await cache.acquire(
      makeKey({ size: 100, mtimeMs: 1000 }),
      () => firstTarget.target,
      async () => firstSession.session,
    );
    lease1.release();

    const lease2 = await cache.acquire(
      makeKey({ size: 100, mtimeMs: 2000 }),
      () => secondTarget.target,
      async () => secondSession.session,
    );
    lease2.release();
    await flushMicrotasks();

    expect(cache.size).toBe(1);
    expect(firstSession.disposed).toHaveBeenCalledTimes(1);
    expect(firstTarget.closed).toHaveBeenCalledTimes(1);
    expect(secondSession.disposed).not.toHaveBeenCalled();

    cache.clear();
  });

  it("enforces maxEntries LRU eviction and defers disposal of active leases until release", async () => {
    const cache = new ExtractorSessionCache({ maxEntries: 2, ttlMs: 30_000 });
    const a = { ...makeTarget("a"), ...makeSession() };
    const b = { ...makeTarget("b"), ...makeSession() };
    const c = { ...makeTarget("c"), ...makeSession() };

    const leaseA = await cache.acquire(makeKey({ filePath: "/tmp/a" }), () => a.target, async () => a.session);
    // Keep leaseA active while adding B and C.
    const leaseB = await cache.acquire(makeKey({ filePath: "/tmp/b" }), () => b.target, async () => b.session);
    leaseB.release();

    // Adding C should evict idle B (not active A).
    const leaseC = await cache.acquire(makeKey({ filePath: "/tmp/c" }), () => c.target, async () => c.session);
    await flushMicrotasks();
    expect(b.disposed).toHaveBeenCalledTimes(1);
    expect(b.closed).toHaveBeenCalledTimes(1);
    expect(a.disposed).not.toHaveBeenCalled();

    // Clearing while A and C are active must not dispose them until released.
    cache.clear();
    await flushMicrotasks();
    expect(a.disposed).not.toHaveBeenCalled();
    expect(c.disposed).not.toHaveBeenCalled();

    leaseA.release();
    leaseC.release();
    await flushMicrotasks();
    expect(a.disposed).toHaveBeenCalledTimes(1);
    expect(a.closed).toHaveBeenCalledTimes(1);
    expect(c.disposed).toHaveBeenCalledTimes(1);
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it("evicts idle entries after ttlMs and cleans up targets when openSession fails", async () => {
    let now = 1_000;
    const cache = new ExtractorSessionCache({ maxEntries: 4, ttlMs: 5_000, now: () => now });
    const good = { ...makeTarget("good"), ...makeSession() };
    const bad = makeTarget("bad");

    await expect(
      cache.acquire(makeKey({ filePath: "/tmp/bad" }), () => bad.target, async () => {
        throw new Error("corrupt");
      }),
    ).rejects.toThrow("corrupt");
    expect(bad.closed).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(0);

    const lease = await cache.acquire(makeKey({ filePath: "/tmp/good" }), () => good.target, async () => good.session);
    lease.release();
    expect(cache.size).toBe(1);

    now += 6_000;
    cache.evictExpired();
    await flushMicrotasks();
    expect(cache.size).toBe(0);
    expect(good.disposed).toHaveBeenCalledTimes(1);
    expect(good.closed).toHaveBeenCalledTimes(1);
  });
});

describe("searchExtractor session reuse", () => {
  it("opens one ExtractorSession across inspect and all target reads and disposes it once", async () => {
    const openCount = vi.fn();
    const disposeCount = vi.fn();
    const extractor = createSessionExtractor(async () => {
      openCount();
      return {
        async inspect() {
          return {
            metadata: {},
            targets: [
              { id: "page:1", title: "Page 1", kind: "page" },
              { id: "page:2", title: "Page 2", kind: "page" },
              { id: "page:3", title: "Page 3", kind: "page" },
            ],
          };
        },
        async read(params) {
          return {
            content: params.target === "page:2" ? "Found needle on page two" : "Other content",
            contentType: "markdown",
            truncated: false,
          };
        },
        dispose: disposeCount,
      };
    });

    const bytes = new Uint8Array([1, 2, 3]);
    const context: ExtractContext = {
      source: new MemoryBinarySource("doc.bin", bytes),
      file: new File([bytes], "doc.bin"),
      vendor: {
        url: async () => "",
        bytes: async () => new Uint8Array(),
      },
      signal: new AbortController().signal,
    };

    const result = await searchExtractor("mock-plugin", extractor, context, { query: "needle" });
    expect(result.totalMatches).toBe(1);
    expect(result.targetsScanned).toBe(3);
    expect(result.hits[0]?.target).toBe("page:2");
    expect(openCount).toHaveBeenCalledTimes(1);
    expect(disposeCount).toHaveBeenCalledTimes(1);
  });
});

describe("persistent AgentService session cache invalidation", () => {
  it("serves consecutive inspect/read/search calls and reflects disk edits immediately", async () => {
    const dir = await mkdtemp(join(tmpdir(), "anyfile-session-cache-"));
    const service = new AgentService({ allowedRoots: [dir], persistent: true });
    try {
      const csvPath = join(dir, "sales.csv");
      await writeFile(csvPath, "Item,Amount\nWidget,100\nGadget,250\n", "utf8");
      const t1 = new Date(Date.now() - 10_000);
      await utimes(csvPath, t1, t1);

      const inspected1 = await service.inspectFile(csvPath);
      expect(inspected1.pluginId).toBe("excel-workbook");
      const read1 = await service.readFile(csvPath);
      expect(read1.content).toContain("Widget");
      const search1 = await service.searchFile(csvPath, { query: "Gadget" });
      expect(search1.totalMatches).toBe(1);

      // Modify the file on disk with a new size and mtime — cache must invalidate immediately.
      await writeFile(csvPath, "Item,Amount\nSprocket,999\nBolt,42\nExtra,7\n", "utf8");
      const t2 = new Date(Date.now() + 10_000);
      await utimes(csvPath, t2, t2);

      const read2 = await service.readFile(csvPath);
      expect(read2.content).toContain("Sprocket");
      expect(read2.content).not.toContain("Widget");
    } finally {
      await service.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
