import { interpolate, selectMessages, type Locale } from "@anyfile/viewer-protocol";
import { createDataTable, createInspectorShell, createKeyValueList, createNotice, createSection, formatBytes, type KeyValueItem } from "@anyfile/viewer-ui";

import type { PickleDocument } from "./parser";

const MAX_RENDERED_GLOBALS = 200;
const MAX_RENDERED_OPCODES = 500;
const MAX_RENDERED_ENTRIES = 200;

export function createPickleView(fileName: string, document: PickleDocument, locale: Locale) {
  const copy = selectMessages(locale, {
    en: {
      description: "Python pickle · static inspection, nothing is executed",
      zipDescription: "PyTorch ZIP checkpoint · static inspection, nothing is executed",
      container: "Container", containerPickle: "Python pickle stream", containerZip: "ZIP checkpoint",
      protocol: "Protocol", opcodes: "Opcodes", memoWrites: "Memo writes",
      globalReferences: "Global references", suspiciousReferences: "Suspicious references",
      tensorRebuilds: "Tensor rebuild calls", archivePath: "Pickle entry", archiveEntries: "Archive entries",
      suspiciousNotice: "Found {count} suspicious global reference(s). A pickle can run code when loaded; Anyfile only inspects its bytes.",
      truncatedNotice: "Scan stopped after {count} opcodes; later opcodes are not shown.",
      noGlobals: "This pickle references no global objects.",
      module: "Module", name: "Name", count: "Count", flag: "Risk",
      flagSuspicious: "suspicious", flagNormal: "—",
      offset: "Offset", opcode: "Opcode", argument: "Argument",
      moreOpcodes: "… {count} more opcodes not shown.",
      moreGlobals: "… {count} more global references not shown.",
      moreEntries: "… {count} more archive entries not shown.",
      entryName: "Name", size: "Size", compressed: "Compressed",
    },
    "zh-CN": {
      description: "Python pickle · 仅静态检查，不执行任何内容",
      zipDescription: "PyTorch ZIP 检查点 · 仅静态检查，不执行任何内容",
      container: "容器", containerPickle: "Python pickle 流", containerZip: "ZIP 检查点",
      protocol: "协议版本", opcodes: "操作码", memoWrites: "memo 写入",
      globalReferences: "全局引用", suspiciousReferences: "可疑引用",
      tensorRebuilds: "张量重建调用", archivePath: "pickle 条目", archiveEntries: "归档条目",
      suspiciousNotice: "发现 {count} 个可疑全局引用。pickle 在被加载时可能执行代码；Anyfile 只检查字节内容。",
      truncatedNotice: "扫描在 {count} 个操作码后停止，后续操作码未显示。",
      noGlobals: "该 pickle 没有引用任何全局对象。",
      module: "模块", name: "名称", count: "次数", flag: "风险",
      flagSuspicious: "可疑", flagNormal: "—",
      offset: "偏移", opcode: "操作码", argument: "参数",
      moreOpcodes: "……还有 {count} 个操作码未显示。",
      moreGlobals: "……还有 {count} 个全局引用未显示。",
      moreEntries: "……还有 {count} 个归档条目未显示。",
      entryName: "名称", size: "大小", compressed: "压缩后",
    },
  });

  const shell = createInspectorShell({
    className: "anyfile-pickle-inspector",
    title: fileName,
    subtitle: document.container === "zip-checkpoint" ? copy.zipDescription : copy.description,
    stats: [
      `protocol ${document.protocol}`,
      `${document.opcodeCount.toLocaleString(locale)} ${copy.opcodes}`,
      `${document.globalCount.toLocaleString(locale)} ${copy.globalReferences}`,
    ],
  });

  const summary: KeyValueItem[] = [
    { label: copy.container, value: document.container === "zip-checkpoint" ? copy.containerZip : copy.containerPickle },
    { label: copy.protocol, value: String(document.protocol), mono: true },
    { label: copy.opcodes, value: document.opcodeCount.toLocaleString(locale) },
    { label: copy.memoWrites, value: document.memoCount.toLocaleString(locale) },
    { label: copy.globalReferences, value: document.globalCount.toLocaleString(locale) },
    { label: copy.suspiciousReferences, value: document.suspiciousCount.toLocaleString(locale) },
    { label: copy.tensorRebuilds, value: document.tensorRebuildCount.toLocaleString(locale) },
  ];
  if (document.archivePath) summary.push({ label: copy.archivePath, value: document.archivePath, mono: true });
  if (document.archiveEntryCount !== undefined) summary.push({ label: copy.archiveEntries, value: document.archiveEntryCount.toLocaleString(locale) });
  shell.viewport.append(createKeyValueList(summary, { variant: "cards" }));

  if (document.suspiciousCount > 0) {
    shell.viewport.append(createNotice(interpolate(copy.suspiciousNotice, { count: document.suspiciousCount }), "warning"));
  }
  if (document.scanTruncated) {
    shell.viewport.append(createNotice(interpolate(copy.truncatedNotice, { count: document.opcodeCount }), "info"));
  }

  if (document.globals.length === 0) {
    shell.viewport.append(createNotice(copy.noGlobals, "info"));
  } else {
    const visible = document.globals.slice(0, MAX_RENDERED_GLOBALS);
    const table = createDataTable({
      className: "anyfile-pickle-inspector__table",
      columns: [
        { label: copy.module, mono: true },
        { label: copy.name, mono: true },
        { label: copy.count, align: "end", mono: true, nowrap: true },
        { label: copy.flag, nowrap: true },
      ],
      rows: visible.map((entry) => [entry.module, entry.name, String(entry.count), entry.suspicious ? copy.flagSuspicious : copy.flagNormal]),
      emptyMessage: copy.noGlobals,
    });
    shell.onDispose(() => table.dispose());
    const content: HTMLElement[] = [table.element];
    if (document.globals.length > visible.length) {
      content.push(createNotice(interpolate(copy.moreGlobals, { count: document.globals.length - visible.length }), "info"));
    }
    shell.viewport.append(createSection(copy.globalReferences, content));
  }

  if (document.archiveEntries && document.archiveEntries.length > 0) {
    const visible = document.archiveEntries.slice(0, MAX_RENDERED_ENTRIES);
    const table = createDataTable({
      className: "anyfile-pickle-inspector__table",
      columns: [
        { label: copy.entryName, mono: true },
        { label: copy.size, align: "end", mono: true, nowrap: true },
        { label: copy.compressed, align: "end", mono: true, nowrap: true },
      ],
      rows: visible.map((entry) => [entry.name, formatBytes(entry.size, locale), formatBytes(entry.compressedSize, locale)]),
    });
    shell.onDispose(() => table.dispose());
    const content: HTMLElement[] = [table.element];
    if (document.archiveEntries.length > visible.length) {
      content.push(createNotice(interpolate(copy.moreEntries, { count: document.archiveEntries.length - visible.length }), "info"));
    }
    shell.viewport.append(createSection(copy.archiveEntries, content));
  }

  const visibleOpcodes = document.opcodes.slice(0, MAX_RENDERED_OPCODES);
  const opcodeTable = createDataTable({
    className: "anyfile-pickle-inspector__table",
    columns: [
      { label: copy.offset, align: "end", mono: true, nowrap: true },
      { label: copy.opcode, mono: true, nowrap: true },
      { label: copy.argument, mono: true },
    ],
    rows: visibleOpcodes.map((opcode) => [String(opcode.offset), opcode.name, opcode.argument ?? ""]),
  });
  shell.onDispose(() => opcodeTable.dispose());
  const opcodeContent: HTMLElement[] = [opcodeTable.element];
  if (document.opcodes.length > visibleOpcodes.length) {
    opcodeContent.push(createNotice(interpolate(copy.moreOpcodes, { count: document.opcodes.length - visibleOpcodes.length }), "info"));
  }
  shell.viewport.append(createSection(copy.opcodes, opcodeContent));

  return { root: shell.root, dispose: () => shell.dispose() };
}
