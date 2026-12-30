import {
  ViewerError,
  localizeText,
  type FileViewerPlugin,
  type LocalizedText,
} from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { plistManifest } from "./manifest";
import { readPlist } from "./parse";
import { PlistError } from "./types";
import { createPlistView } from "./ui";

const INVALID_MESSAGE: LocalizedText = {
  en: "The file is damaged or is not a valid property list.",
  "zh-CN": "文件已损坏，或不是有效的属性列表。",
};

const LIMIT_MESSAGE: LocalizedText = {
  en: "The property list exceeds the 16 MiB limit.",
  "zh-CN": "属性列表超过 16 MiB 上限，无法打开。",
};

export const plistViewer: FileViewerPlugin = createInspectorViewer({
  manifest: plistManifest,
  messages: {
    ready: { en: "Property list opened", "zh-CN": "属性列表已打开" },
    invalid: INVALID_MESSAGE,
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading property list…", "zh-CN": "正在读取属性列表…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return readPlist(file, signal);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing property list…", "zh-CN": "正在整理属性列表…" },
        locale,
      ),
    });
    return createPlistView(file.name, document, locale);
  },
  mapError(error, { locale }) {
    if (error instanceof PlistError) {
      const message = localizeText(
        error.code === "resource-limit" ? LIMIT_MESSAGE : INVALID_MESSAGE,
        locale,
      );
      return new ViewerError(error.code, message, { cause: error });
    }
    return undefined;
  },
});

export { plistManifest } from "./manifest";
