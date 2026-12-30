import { ViewerError, localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { devWasmManifest } from "./manifest";
import { parseWasm } from "./parser";
import { createWasmView } from "./ui";

const MESSAGES = {
  parsing: { en: "Parsing WebAssembly structure…", "zh-CN": "正在解析 WebAssembly 结构…" },
  ready: { en: "WebAssembly module opened", "zh-CN": "WebAssembly 模块已打开" },
  invalid: {
    en: "The file is not a valid WebAssembly module.",
    "zh-CN": "文件不是有效的 WebAssembly 模块。",
  },
} as const;

export const devWasmViewer: FileViewerPlugin = createInspectorViewer({
  manifest: devWasmManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  load({ file, locale, reportProgress, signal }) {
    reportProgress({ stage: "parsing", message: localizeText(MESSAGES.parsing, locale) });
    return parseWasm(file, signal);
  },
  render(wasmModule, { file, locale }) {
    return createWasmView(file.name, wasmModule, locale);
  },
  mapError(error, { locale }) {
    if (error instanceof ViewerError) {
      return new ViewerError(error.code, localizeText(MESSAGES.invalid, locale), { cause: error });
    }
    return undefined;
  },
});

export { devWasmManifest } from "./manifest";
