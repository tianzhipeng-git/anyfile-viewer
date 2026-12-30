import { ViewerError, abortError, localizeText, type FileViewerPlugin } from "@anyfile/viewer-protocol";
import { createInspectorViewer } from "@anyfile/viewer-ui";

import { MAX_CERTIFICATE_FILE_BYTES as MAX_FILE_BYTES, fingerprints } from "./certificate";
import { decodeFile } from "./container";
import { certificateManifest } from "./manifest";
import { inspectCertificate } from "./probe";
import { createCertificateView, type ViewCertificate } from "./ui";

const MESSAGES = {
  reading: { en: "Reading certificate file…", "zh-CN": "正在读取证书文件…" },
  parsing: { en: "Parsing X.509 certificate…", "zh-CN": "正在解析 X.509 证书…" },
  ready: { en: "Certificate opened", "zh-CN": "证书已打开" },
  invalid: {
    en: "The file is damaged or does not contain an X.509 certificate, CSR or PKCS#7 bundle.",
    "zh-CN": "文件已损坏，或不包含可读取的 X.509 证书、CSR 或 PKCS#7 包。",
  },
  tooLarge: {
    en: "This file is larger than the 8 MiB certificate limit.",
    "zh-CN": "该文件超过 8 MiB 的证书查看上限。",
  },
} as const;

export const certificateViewer: FileViewerPlugin = createInspectorViewer({
  manifest: certificateManifest,
  messages: { ready: MESSAGES.ready, invalid: MESSAGES.invalid },
  async load(context) {
    const { file, locale, reportProgress, signal } = context;
    if (file.size > MAX_FILE_BYTES) {
      throw new ViewerError("resource-limit", localizeText(MESSAGES.tooLarge, locale));
    }
    if (!(await inspectCertificate(context))) {
      throw new ViewerError("invalid-file", localizeText(MESSAGES.invalid, locale));
    }

    reportProgress({
      stage: "reading",
      message: localizeText(MESSAGES.reading, locale),
      loaded: 0,
      total: file.size,
    });
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal.aborted) throw abortError();

    reportProgress({ stage: "parsing", message: localizeText(MESSAGES.parsing, locale) });
    return decodeFile(bytes);
  },
  async render(decoded, { file, locale, signal }) {
    if (decoded.kind === "csr" && decoded.csr) {
      const prints = await fingerprints(decoded.csr.der, signal);
      return createCertificateView({
        kind: "csr",
        csr: decoded.csr,
        csrFingerprints: prints,
        certificates: [],
        fileName: file.name,
        fileSize: file.size,
        locale,
      });
    }
    const certificates: ViewCertificate[] = [];
    for (const report of decoded.certificates) {
      certificates.push({ report, fingerprints: await fingerprints(report.der, signal) });
    }
    if (signal.aborted) throw abortError();
    return createCertificateView({
      kind: decoded.kind,
      certificates,
      fileName: file.name,
      fileSize: file.size,
      locale,
    });
  },
});

export { certificateManifest } from "./manifest";
