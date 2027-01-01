import { ViewerError, localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { devNativeBinaryManifest } from "./manifest";
import { parseNativeBinary } from "./parser";
import { createNativeBinaryView } from "./ui";

const MESSAGES = {
  parsing: { en: "Parsing native binary structure…", "zh-CN": "正在解析原生二进制结构…" },
  ready: { en: "Native binary structure opened", "zh-CN": "原生二进制结构已打开" },
  invalid: {
    en: "The file is not a supported native binary or archive format.",
    "zh-CN": "文件不是受支持的原生二进制或归档格式。",
  },
  limit: {
    en: "The native binary structure exceeds browser safety limits.",
    "zh-CN": "原生二进制结构超出浏览器安全解析上限。",
  },
} as const;

export const devNativeBinaryViewer: FileViewerPlugin = createInspectorViewer({
  manifest: devNativeBinaryManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({ stage: "parsing", message: localizeText(MESSAGES.parsing, locale) });
    return parseNativeBinary(file, signal);
  },
  render(report, { file, locale }) {
    return createNativeBinaryView(file.name, report, locale);
  },
  mapError(error, { locale }) {
    if (error instanceof ViewerError) {
      return new ViewerError(
        error.code,
        localizeText(error.code === "resource-limit" ? MESSAGES.limit : MESSAGES.invalid, locale),
        { cause: error },
      );
    }
    return undefined;
  },
});

export { devNativeBinaryManifest } from "./manifest";
