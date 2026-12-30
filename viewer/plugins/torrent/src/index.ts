import { localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { bittorrentManifest } from "./manifest";
import { readTorrent } from "./parse";
import { createTorrentView } from "./ui";

export const bittorrentViewer: FileViewerPlugin = createInspectorViewer({
  manifest: bittorrentManifest,
  messages: {
    ready: { en: "Torrent file opened", "zh-CN": "种子文件已打开" },
    invalid: {
      en: "The file is damaged or is not a valid torrent file.",
      "zh-CN": "文件已损坏，或不是有效的种子文件。",
    },
  },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({
      stage: "reading",
      message: localizeText(
        { en: "Reading torrent file…", "zh-CN": "正在读取种子文件…" },
        locale,
      ),
      loaded: 0,
      total: file.size,
    });
    return readTorrent(file, signal, reportProgress, locale);
  },
  render(document, { file, locale, reportProgress }) {
    reportProgress({
      stage: "rendering",
      message: localizeText(
        { en: "Preparing torrent metadata…", "zh-CN": "正在整理种子元数据…" },
        locale,
      ),
    });
    return createTorrentView(file.name, document, locale);
  },
});

export { bittorrentManifest } from "./manifest";
