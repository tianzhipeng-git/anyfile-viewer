import type { Locale } from "@anyfile/viewer-protocol";
import { createSvgPagedView, type CachedSvgPage } from "@anyfile/viewer-rendering/svg-paged";
import type { PublisherCopy } from "./messages";
import { MAX_RENDER_PIXELS, MAX_SVG_LENGTH } from "./types";
import type { PublisherClient } from "./worker-client";

export function createPublisherView(
  fileName: string,
  locale: Locale,
  pageCount: number,
  firstPage: CachedSvgPage,
  client: PublisherClient,
  copy: PublisherCopy,
  signal: AbortSignal,
) {
  return createSvgPagedView({
    pluginId: "microsoft-publisher",
    className: "anyfile-publisher-viewer",
    fileName,
    locale,
    pageCount,
    firstPage,
    loadPageSvg: (index) => client.page(index),
    maxSvgLength: MAX_SVG_LENGTH,
    maxRenderPixels: MAX_RENDER_PIXELS,
    copy,
    signal,
  });
}
