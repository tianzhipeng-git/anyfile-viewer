"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRightIcon, SearchIcon, XIcon } from "lucide-react";

import { IsolationBoundaryLink } from "@/components/isolation-boundary-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localePath, type PublishedLocale } from "@/i18n/config";
import type { AppDictionary } from "@/i18n/types";
import type { FormatMatrixCategory, FormatMatrixRow } from "@/lib/format-matrix";

type CapabilityFilter = "all" | "extract" | "query" | "node-render" | "chromium-render";

type FormatsDirectoryProps = {
  locale: PublishedLocale;
  categories: readonly FormatMatrixCategory[];
  rows: readonly FormatMatrixRow[];
  copy: AppDictionary["formatsDirectory"];
};

function matchesQuery(row: FormatMatrixRow, normalized: string): boolean {
  if (!normalized) return true;
  const bare = normalized.replace(/^\.+/, "");
  if (row.extension.includes(bare)) return true;
  if (row.aliases.some((alias) => alias.includes(bare))) return true;
  if (row.name.toLowerCase().includes(normalized)) return true;
  if (row.categoryName.toLowerCase().includes(normalized)) return true;
  if (row.plugins.some((plugin) => plugin.id.includes(normalized) || plugin.name.toLowerCase().includes(normalized))) {
    return true;
  }
  return false;
}

function matchesCapability(row: FormatMatrixRow, capability: CapabilityFilter): boolean {
  switch (capability) {
    case "all":
      return true;
    case "extract":
      return row.agentExtract;
    case "query":
      return row.agentQuery;
    case "node-render":
      return row.agentRender === "node";
    case "chromium-render":
      return row.agentRender === "chromium";
  }
}

export function FormatsDirectory({ locale, categories, rows, copy }: FormatsDirectoryProps) {
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [capability, setCapability] = useState<CapabilityFilter>("all");
  const searchId = useId();
  const captionId = useId();

  const normalizedQuery = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      rows.filter(
        (row) =>
          (selectedCategory === "all" || row.categoryId === selectedCategory)
          && matchesCapability(row, capability)
          && matchesQuery(row, normalizedQuery),
      ),
    [rows, selectedCategory, capability, normalizedQuery],
  );

  const hasFilters = normalizedQuery.length > 0 || selectedCategory !== "all" || capability !== "all";

  const capabilityOptions: readonly { id: CapabilityFilter; label: string }[] = [
    { id: "all", label: copy.capAll },
    { id: "extract", label: copy.capExtract },
    { id: "query", label: copy.capQuery },
    { id: "node-render", label: copy.capNodeRender },
    { id: "chromium-render", label: copy.capChromiumRender },
  ];

  function clearAll() {
    setQuery("");
    setSelectedCategory("all");
    setCapability("all");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 rounded-xl border bg-background p-4 sm:p-5">
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">{copy.searchLabel}</label>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={copy.searchPlaceholder}
            className="h-10 pr-9 pl-9"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={copy.clearFilters}
              className="absolute top-1/2 right-2.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={copy.colCategory}>
            <Button
              type="button"
              size="sm"
              variant={selectedCategory === "all" ? "default" : "outline"}
              aria-pressed={selectedCategory === "all"}
              onClick={() => setSelectedCategory("all")}
            >
              {copy.allCategories} ({rows.length})
            </Button>
            {categories.map((category) => (
              <Button
                key={category.slug}
                type="button"
                size="sm"
                variant={selectedCategory === category.slug ? "default" : "outline"}
                aria-pressed={selectedCategory === category.slug}
                onClick={() => setSelectedCategory(category.slug)}
              >
                {category.name} ({category.count})
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={copy.capabilityLabel}>
            <span className="mr-1 text-xs font-medium text-muted-foreground">{copy.capabilityLabel}:</span>
            {capabilityOptions.map((option) => (
              <Button
                key={option.id}
                type="button"
                size="xs"
                variant={capability === option.id ? "secondary" : "ghost"}
                aria-pressed={capability === option.id}
                onClick={() => setCapability(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" role="status">
          {copy.resultsCount
            .replace("{count}", String(filtered.length))
            .replace("{total}", String(rows.length))}
        </p>
        {hasFilters && (
          <Button type="button" size="sm" variant="ghost" onClick={clearAll}>
            {copy.clearFilters}
          </Button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border bg-background px-6 py-12 text-center">
          <h2 className="text-lg font-semibold">{copy.emptyTitle}</h2>
          <p className="max-w-lg text-sm leading-6 text-muted-foreground">{copy.emptyDescription}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {hasFilters && (
              <Button type="button" variant="outline" size="sm" onClick={clearAll}>
                {copy.clearFilters}
              </Button>
            )}
            <Button nativeButton={false} size="sm" render={<IsolationBoundaryLink href={localePath(locale, "/view")} />}>
              {copy.openAnyFile}
              <ArrowUpRightIcon data-icon="inline-end" />
            </Button>
          </div>
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={captionId}
          className="max-h-[70dvh] overflow-auto rounded-xl border bg-background focus-visible:outline-2 focus-visible:outline-ring"
        >
          <table className="w-full min-w-[680px] border-separate border-spacing-0 text-left text-sm">
            <caption id={captionId} className="sr-only">{copy.tableCaption}</caption>
            <thead className="sticky top-0 z-10 bg-muted text-foreground">
              <tr>
                <th scope="col" className="border-b px-4 py-3 font-semibold">{copy.colFormat}</th>
                <th scope="col" className="border-b px-4 py-3 font-semibold">{copy.colCategory}</th>
                <th scope="col" className="border-b px-4 py-3 font-semibold">{copy.colWeb}</th>
                <th scope="col" className="border-b px-4 py-3 font-semibold">{copy.colAgent}</th>
                <th scope="col" className="border-b px-4 py-3 text-right font-semibold">{copy.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const primaryPlugin = row.plugins[0];
                return (
                  <tr key={row.extension} className="transition-colors hover:bg-muted/40">
                    <th scope="row" className="border-b px-4 py-3 align-top font-normal">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.hasFormatPage ? (
                            <Link
                              href={localePath(locale, `/formats/${row.extension}`)}
                              className="font-mono text-sm font-semibold text-primary hover:underline"
                            >
                              .{row.extension}
                            </Link>
                          ) : (
                            <span className="font-mono text-sm font-semibold text-foreground">.{row.extension}</span>
                          )}
                          {row.aliases.map((alias) => (
                            <span
                              key={alias}
                              className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
                            >
                              .{alias}
                            </span>
                          ))}
                        </div>
                        <span className="text-xs text-muted-foreground">{row.name}</span>
                      </div>
                    </th>
                    <td className="border-b px-4 py-3 align-top">
                      <Link
                        href={localePath(locale, `/categories/${row.categoryId}`)}
                        className="text-xs font-medium text-foreground hover:text-primary hover:underline"
                      >
                        {row.categoryName}
                      </Link>
                    </td>
                    <td className="border-b px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">
                          {copy.badgeWeb} · L{row.typicalLevel}
                        </Badge>
                        {primaryPlugin && (
                          primaryPlugin.published ? (
                            <Link
                              href={localePath(locale, `/plugins/${primaryPlugin.id}`)}
                              className="font-mono text-xs text-muted-foreground hover:text-primary hover:underline"
                            >
                              {primaryPlugin.id}
                            </Link>
                          ) : (
                            <span className="font-mono text-xs text-muted-foreground">{primaryPlugin.id}</span>
                          )
                        )}
                      </div>
                    </td>
                    <td className="border-b px-4 py-3 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        {row.agentExtract && <Badge variant="secondary">{copy.badgeExtract}</Badge>}
                        {row.agentQuery && <Badge variant="secondary">{copy.badgeQuery}</Badge>}
                        {row.agentRender === "node" && <Badge variant="outline">{copy.badgeNodeRender}</Badge>}
                        {row.agentRender === "chromium" && <Badge variant="outline">{copy.badgeChromiumRender}</Badge>}
                        {row.agentEntries && <Badge variant="outline">{copy.badgeEntries}</Badge>}
                      </div>
                    </td>
                    <td className="border-b px-4 py-3 text-right align-top whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        {row.hasFormatPage && (
                          <Link
                            href={localePath(locale, `/formats/${row.extension}`)}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            {copy.viewGuide}
                          </Link>
                        )}
                        <IsolationBoundaryLink
                          href={localePath(locale, "/view")}
                          className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          {copy.openViewer}
                          <ArrowUpRightIcon className="size-3" aria-hidden="true" />
                        </IsolationBoundaryLink>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
