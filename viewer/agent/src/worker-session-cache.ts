import type { BinarySource, ExtractorSession, WorkspaceReader } from "@anyfile/viewer-protocol";

export interface SessionCacheKey {
  readonly pluginId: string;
  readonly filePath: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly workspaceRoot?: string;
  readonly entryChain?: readonly string[];
}

export interface SessionTarget {
  readonly file: File;
  readonly source: BinarySource;
  readonly workspace?: WorkspaceReader;
  close(): void;
}

export interface SessionLease {
  readonly session: ExtractorSession;
  release(): void;
}

export interface ExtractorSessionCacheOptions {
  /** Max concurrent cached sessions in the worker. Default: 8. */
  readonly maxEntries?: number;
  /** Idle TTL in ms before evicting an unused session. Default: 60_000. */
  readonly ttlMs?: number;
  /** Injectable clock for deterministic tests. */
  readonly now?: () => number;
}

interface CacheEntry {
  readonly key: string;
  readonly identity: string;
  readonly session: ExtractorSession;
  readonly closeTarget: () => void;
  lastUsedAt: number;
  activeCount: number;
  pendingDispose: boolean;
  disposed: boolean;
}

export const DEFAULT_SESSION_CACHE_MAX_ENTRIES = 8;
export const DEFAULT_SESSION_CACHE_TTL_MS = 60_000;

function serializeKey(key: SessionCacheKey): string {
  const chain = key.entryChain?.length ? key.entryChain.join("\0") : "";
  return `${key.pluginId}\0${key.filePath}\0${key.size}\0${key.mtimeMs}\0${key.workspaceRoot ?? ""}\0${chain}`;
}

function serializeIdentity(key: SessionCacheKey): string {
  const chain = key.entryChain?.length ? key.entryChain.join("\0") : "";
  return `${key.pluginId}\0${key.filePath}\0${key.workspaceRoot ?? ""}\0${chain}`;
}

/**
 * Worker-side bounded LRU cache for reusable `ExtractorSession` instances.
 *
 * Keyed by `(pluginId, filePath, size, mtimeMs, workspaceRoot, entryChain)` so edits on disk
 * automatically invalidate stale handles. Active leases are refcounted so an in-flight call
 * never has its session or underlying `DiskBinarySource` disposed out from under it.
 */
export class ExtractorSessionCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private sweepTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ExtractorSessionCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_SESSION_CACHE_MAX_ENTRIES);
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_SESSION_CACHE_TTL_MS);
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  async acquire(
    rawKey: SessionCacheKey,
    openTarget: () => SessionTarget | Promise<SessionTarget>,
    openSession: (target: SessionTarget) => Promise<ExtractorSession>,
  ): Promise<SessionLease> {
    const key = serializeKey(rawKey);
    const identity = serializeIdentity(rawKey);
    const existing = this.entries.get(key);
    const currentTime = this.now();

    if (existing) {
      if (existing.activeCount > 0 || currentTime - existing.lastUsedAt <= this.ttlMs) {
        // Refresh LRU position.
        this.entries.delete(key);
        this.entries.set(key, existing);
        existing.activeCount += 1;
        existing.lastUsedAt = currentTime;
        return this.createLease(existing);
      }
      this.evictEntry(existing);
    }

    // Eagerly evict stale entries for the same file whose size/mtime changed.
    for (const candidate of this.entries.values()) {
      if (candidate.identity === identity && candidate.key !== key) {
        this.evictEntry(candidate);
      }
    }

    const target = await openTarget();
    let session: ExtractorSession;
    try {
      session = await openSession(target);
    } catch (error) {
      try {
        target.close();
      } catch {
        // Ignore target close errors when openSession already failed.
      }
      throw error;
    }

    // If another request populated the same key while we were opening, evict the older one.
    const raced = this.entries.get(key);
    if (raced) {
      this.evictEntry(raced);
    }

    const entry: CacheEntry = {
      key,
      identity,
      session,
      closeTarget: () => target.close(),
      lastUsedAt: this.now(),
      activeCount: 1,
      pendingDispose: false,
      disposed: false,
    };
    this.entries.set(key, entry);
    this.evictOverflow(entry);
    this.scheduleSweep();
    return this.createLease(entry);
  }

  evictExpired(): void {
    const currentTime = this.now();
    for (const entry of [...this.entries.values()]) {
      if (entry.activeCount === 0 && currentTime - entry.lastUsedAt >= this.ttlMs) {
        this.evictEntry(entry);
      }
    }
    this.scheduleSweep();
  }

  clear(): void {
    this.clearSweepTimer();
    for (const entry of [...this.entries.values()]) {
      this.evictEntry(entry);
    }
  }

  private createLease(entry: CacheEntry): SessionLease {
    let released = false;
    return {
      session: entry.session,
      release: () => {
        if (released) return;
        released = true;
        entry.activeCount = Math.max(0, entry.activeCount - 1);
        entry.lastUsedAt = this.now();
        if (entry.pendingDispose && entry.activeCount === 0) {
          this.disposeEntry(entry);
        } else if (this.entries.size > 0) {
          this.scheduleSweep();
        }
      },
    };
  }

  private evictOverflow(keep: CacheEntry): void {
    if (this.entries.size <= this.maxEntries) return;
    // Prefer evicting idle LRU entries first.
    for (const entry of [...this.entries.values()]) {
      if (this.entries.size <= this.maxEntries) return;
      if (entry === keep || entry.activeCount > 0) continue;
      this.evictEntry(entry);
    }
    // If all remaining entries are active, detach oldest non-keep entries so they dispose on release.
    for (const entry of [...this.entries.values()]) {
      if (this.entries.size <= this.maxEntries) return;
      if (entry === keep) continue;
      this.evictEntry(entry);
    }
  }

  private evictEntry(entry: CacheEntry): void {
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
    }
    if (entry.activeCount > 0) {
      entry.pendingDispose = true;
    } else {
      this.disposeEntry(entry);
    }
  }

  private disposeEntry(entry: CacheEntry): void {
    if (entry.disposed) return;
    entry.disposed = true;
    void Promise.resolve()
      .then(() => entry.session.dispose())
      .catch(() => undefined)
      .finally(() => {
        try {
          entry.closeTarget();
        } catch {
          // Ignore close errors during eviction cleanup.
        }
      });
  }

  private clearSweepTimer(): void {
    if (this.sweepTimer !== null) {
      clearTimeout(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  private scheduleSweep(): void {
    this.clearSweepTimer();
    if (this.entries.size === 0) return;
    const currentTime = this.now();
    let earliestRemaining = this.ttlMs;
    for (const entry of this.entries.values()) {
      const remaining = Math.max(50, this.ttlMs - (currentTime - entry.lastUsedAt));
      if (remaining < earliestRemaining) earliestRemaining = remaining;
    }
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null;
      this.evictExpired();
    }, earliestRemaining);
    this.sweepTimer.unref();
  }
}
