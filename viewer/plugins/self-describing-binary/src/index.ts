import {
  ViewerError,
  localizeText,
  type FileViewerPlugin,
  type LocalizedText,
} from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { selfDescribingBinaryManifest } from "./manifest";
import { loadFromBlob } from "./load";
import { DecodeError } from "./values";
import { createSelfDescribingView } from "./ui";

const INVALID_MESSAGE: LocalizedText = {
  en: "The file is damaged or is not a valid BSON, CBOR, or MessagePack document.",
  "zh-CN": "文件已损坏，或不是有效的 BSON / CBOR / MessagePack 文档。",
};

const LIMIT_MESSAGE: LocalizedText = {
  en: "The document exceeds the 64 MiB limit.",
  "zh-CN": "文档超过 64 MiB 上限，无法打开。",
};

export const selfDescribingBinaryViewer: FileViewerPlugin = createInspectorViewer({
  manifest: selfDescribingBinaryManifest,
  messages: {
    ready: { en: "Document opened", "zh-CN": "文档已打开" },
    invalid: INVALID_MESSAGE,
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading document…", "zh-CN": "正在读取文档…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return loadFromBlob(file, file.name, signal);
  },
  render(result, { file, locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing document…", "zh-CN": "正在整理文档…" },
        locale,
      ),
    });
    return createSelfDescribingView(file.name, result.format, result.value, locale);
  },
  mapError(error, { locale }) {
    if (error instanceof DecodeError) {
      const message = localizeText(
        error.code === "resource-limit" ? LIMIT_MESSAGE : INVALID_MESSAGE,
        locale,
      );
      return new ViewerError(error.code, message, { cause: error });
    }
    return undefined;
  },
});

export { selfDescribingBinaryManifest } from "./manifest";
