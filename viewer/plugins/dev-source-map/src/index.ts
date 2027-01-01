import { ViewerError, localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { devSourceMapManifest } from "./manifest";
import { MAX_SOURCE_MAP_BYTES, parseSourceMap } from "./parser";
import { createSourceMapView } from "./ui";

const MESSAGES = {
  parsing: { en: "Parsing source map…", "zh-CN": "正在解析 source map…" },
  ready: { en: "Source map opened", "zh-CN": "Source map 已打开" },
  invalid: {
    en: "The file is not a valid ECMA-426 source map.",
    "zh-CN": "文件不是有效的 ECMA-426 source map。",
  },
  fileTooLarge: {
    en: "The source map file exceeds the 128 MiB safe limit.",
    "zh-CN": "Source map 文件超过 128 MiB 安全上限。",
  },
  limit: {
    en: "The source map exceeds safe parsing limits.",
    "zh-CN": "Source map 超出安全解析上限。",
  },
} as const;

export const devSourceMapViewer: FileViewerPlugin = createInspectorViewer({
  manifest: devSourceMapManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    if (file.size > MAX_SOURCE_MAP_BYTES) {
      throw new ViewerError("resource-limit", localizeText(MESSAGES.fileTooLarge, locale));
    }
    reportProgress({ stage: "parsing", message: localizeText(MESSAGES.parsing, locale) });
    return parseSourceMap(file, signal);
  },
  render(document, { file, locale }) {
    return createSourceMapView(file.name, document, locale);
  },
  mapError(error, { file, locale }) {
    if (error instanceof ViewerError && error.code === "resource-limit") {
      return new ViewerError(
        "resource-limit",
        localizeText(file.size > MAX_SOURCE_MAP_BYTES ? MESSAGES.fileTooLarge : MESSAGES.limit, locale),
        { cause: error },
      );
    }
    if (error instanceof ViewerError) {
      return new ViewerError(error.code, localizeText(MESSAGES.invalid, locale), { cause: error });
    }
    return undefined;
  },
});

export { devSourceMapManifest } from "./manifest";
