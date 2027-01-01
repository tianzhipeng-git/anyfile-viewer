import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { blobReader, loadIso } from "./load";
import { isoManifest } from "./manifest";
import { createIsoView } from "./ui";

const MESSAGES = {
  reading: { en: "Reading disc image…", "zh-CN": "正在读取光盘镜像…" },
  parsing: { en: "Parsing ISO 9660 file system…", "zh-CN": "正在解析 ISO 9660 文件系统…" },
  ready: { en: "Disc image opened", "zh-CN": "光盘镜像已打开" },
  invalid: {
    en: "The file is damaged or is not a readable ISO 9660 disc image.",
    "zh-CN": "文件已损坏，或不是可读取的 ISO 9660 光盘镜像。",
  },
} as const;

export const isoViewer: FileViewerPlugin = createInspectorViewer({
  manifest: isoManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    const reader = blobReader(file, signal);
    reportProgress({ stage: "parsing", message: localizeText(MESSAGES.parsing, locale) });
    return loadIso(reader, file.size, signal);
  },
  render(image, { file, locale }) {
    return createIsoView({ image, fileName: file.name, locale });
  },
});

export { isoManifest } from "./manifest";
