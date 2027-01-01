/** Normalizes a ZIP package path: converts `\` to `/`, collapses `.` and `..`, strips leading `/`. */
export function normalizeZipEntryPath(path: string): string {
  const parts: string[] = [];
  for (const segment of path.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

/** Returns the final path segment (basename) of a normalized ZIP entry path. */
export function entryBasename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/**
 * Resolves a requested Agent `openEntry` identifier against a list of package entries:
 * 1. Strips optional `prefix` (e.g. `"entry:"`)
 * 2. Matches exact normalized path case-insensitively
 * 3. Falls back to a unique basename match
 */
export function resolveZipEntryMatch<T extends { readonly path: string }>(
  entries: readonly T[],
  requested: string,
  options?: { readonly prefix?: string },
): T | undefined {
  const prefix = options?.prefix;
  const raw = prefix && requested.startsWith(prefix) ? requested.slice(prefix.length) : requested;
  const normalized = normalizeZipEntryPath(raw).toLowerCase();
  if (!normalized) return undefined;

  const exact = entries.find((item) => normalizeZipEntryPath(item.path).toLowerCase() === normalized);
  if (exact) return exact;

  const base = entryBasename(normalized);
  const byBase = entries.filter((item) => {
    const candidate = normalizeZipEntryPath(item.path).toLowerCase();
    return candidate === base || candidate.endsWith(`/${base}`);
  });
  return byBase.length === 1 ? byBase[0] : undefined;
}
