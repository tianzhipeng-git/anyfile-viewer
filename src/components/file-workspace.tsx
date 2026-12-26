"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { currentEntry, fileProperties, track, trackRemoteOpenFailure, type FileSource } from "@/lib/analytics/events";
import { formatNumber } from "@anyfile/i18n";
import {
  AlertCircleIcon,
  FileIcon,
  LinkIcon,
  FolderOpenIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { PublicFileControls } from "@/components/public-file-controls";
import { downloadPublicFile, PublicFileError } from "@/lib/public-file";
import { FileTree } from "@/components/file-tree";
import { ViewerHost } from "@/components/viewer-host";
import { WorkspaceWelcome } from "@/components/workspace-welcome";
import { WorkspaceSidebarResizer } from "@/components/workspace-sidebar-resizer";
import {
  browserFileEntries,
  directoryHandleChildren,
  directoryHandleEntries,
  fileHandleEntries,
  isAbortError,
  type WorkspaceTreeEntry,
} from "@/lib/file-system-access";
import {
  createMemoryWorkspaceReader,
  createWorkspaceReader,
} from "@/lib/workspace-reader";
import { readWorkspaceSession, writeWorkspaceSession } from "@/lib/workspace-session";
import type { PublishedLocale } from "@/i18n/config";
import type { AppDictionary } from "@/i18n/types";

function formatBytes(bytes: number, locale: PublishedLocale) {
  if (bytes < 1024) return `${formatNumber(bytes, locale)} B`;
  if (bytes < 1024 ** 2) return `${formatNumber(bytes / 1024, locale, { maximumFractionDigits: 1 })} KB`;
  return `${formatNumber(bytes / 1024 ** 2, locale, { maximumFractionDigits: 1 })} MB`;
}

export function FileWorkspace({ locale, dictionary, embedded = false }: { locale: PublishedLocale; dictionary: AppDictionary; embedded?: boolean }) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = fileInputRef.current;
    const cancel = () => track("file_picker_cancelled", { task_entry: currentEntry() });
    input?.addEventListener("cancel", cancel);
    return () => input?.removeEventListener("cancel", cancel);
  }, []);
  const readRequestId = useRef(0);
  const sampleFiles = useRef(new WeakSet<File>());
  const remoteFiles = useRef(new WeakSet<File>());
  const downloadRequest = useRef<AbortController | null>(null);
  useEffect(() => () => downloadRequest.current?.abort(), []);
  const restored = embedded ? undefined : readWorkspaceSession();
  const [entries, setEntries] = useState<WorkspaceTreeEntry[]>(restored?.entries ?? []);
  const [rootDirectory, setRootDirectory] = useState<FileSystemDirectoryHandle | undefined>(restored?.rootDirectory);
  const [selectedEntry, setSelectedEntry] = useState<WorkspaceTreeEntry | undefined>(restored?.selectedEntry);
  const [selectedFile, setSelectedFile] = useState<File | undefined>(restored?.selectedFile);
  const [fileSource, setFileSource] = useState<FileSource>(restored?.fileSource ?? "user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(!embedded);
  const [sidebarWidth, setSidebarWidth] = useState(restored?.sidebarWidth ?? 300);
  // Keep the in-memory handoff current so a client-side language switch (which
  // remounts this component) restores the same file and tree. Embedded embeds
  // are isolated and never participate.
  useEffect(() => {
    if (embedded) return;
    writeWorkspaceSession({ entries, rootDirectory, selectedEntry, selectedFile, fileSource, sidebarWidth });
  }, [embedded, entries, rootDirectory, selectedEntry, selectedFile, fileSource, sidebarWidth]);
  const [linkControlsOpen, setLinkControlsOpen] = useState(false);
  const linkControlsId = useId();
  const directoryWorkspace = useMemo(
    () => createWorkspaceReader(rootDirectory, selectedEntry),
    [rootDirectory, selectedEntry],
  );
  const memoryWorkspace = useMemo(
    () => createMemoryWorkspaceReader(entries, selectedEntry),
    [entries, selectedEntry],
  );
  const workspace = rootDirectory ? directoryWorkspace : memoryWorkspace;

  async function selectEntry(entry: WorkspaceTreeEntry) {
    if (entry.kind !== "file") return;
    downloadRequest.current?.abort();
    const requestId = ++readRequestId.current;
    setSelectedEntry(entry);
    setSelectedFile(undefined);
    setError("");
    setBusy(true);

    try {
      const file = entry.file ?? await entry.handle.getFile();
      if (requestId !== readRequestId.current) return;
      track("file_selected", { ...fileProperties(file), file_source: sampleFiles.current.has(file) ? "sample" : remoteFiles.current.has(file) ? "remote" : "user", task_entry: currentEntry() });
      setFileSource(sampleFiles.current.has(file) ? "sample" : remoteFiles.current.has(file) ? "remote" : "user");
      setSelectedFile(file);

    } catch {
      if (requestId === readRequestId.current) {
        setError(dictionary.workspace.readFileFailed);
      }
    } finally {
      if (requestId === readRequestId.current) setBusy(false);
    }
  }

  async function loadFileHandles(handles: FileSystemFileHandle[]) {
    setError("");
    const nextEntries = fileHandleEntries(handles);
    setRootDirectory(undefined);
    setEntries(nextEntries);
    if (nextEntries[0]) await selectEntry(nextEntries[0]);
  }

  async function loadBrowserFiles(files: File[]) {
    setError("");
    const nextEntries = browserFileEntries(files);
    setRootDirectory(undefined);
    setEntries(nextEntries);
    if (nextEntries[0]) await selectEntry(nextEntries[0]);
  }

  async function loadDirectoryHandle(handle: FileSystemDirectoryHandle) {
    downloadRequest.current?.abort();
    readRequestId.current += 1;
    setSelectedEntry(undefined);
    setSelectedFile(undefined);
    setBusy(true);
    setError("");
    try {
      const nextEntries = await directoryHandleEntries(handle, locale);
      setRootDirectory(handle);
      setEntries(nextEntries);
      const firstFile = nextEntries.find((entry) => entry.kind === "file");
      if (firstFile) await selectEntry(firstFile);
    } catch {
      setError(dictionary.workspace.readFolderFailed);
    } finally {
      setBusy(false);
    }
  }

  function cancelDownload() {
    downloadRequest.current?.abort();
    readRequestId.current += 1;
    setBusy(false);
  }

  async function openPublicFile(value: string) {
    const startedAt = performance.now();
    downloadRequest.current?.abort();
    const controller = new AbortController();
    downloadRequest.current = controller;
    const requestId = ++readRequestId.current;
    setSelectedFile(undefined);
    setSelectedEntry(undefined);
    setRootDirectory(undefined);
    setEntries([]);
    setBusy(true);
    setError("");
    try {
      const file = await downloadPublicFile(value, window.location.origin, controller.signal);
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      const source = new URL(value);
      if (source.origin === window.location.origin && source.pathname.startsWith("/samples/")) sampleFiles.current.add(file);
      else remoteFiles.current.add(file);
      await loadBrowserFiles([file]);
    } catch (failure) {
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      const code = failure instanceof PublicFileError ? failure.code : "fetch-failed";
      trackRemoteOpenFailure(value, code, currentEntry(), startedAt);
      const messages = locale === "zh-CN" ? {
        "invalid-url": "请输入不含认证信息、查询参数或片段的公开文件直链。",
        "resource-limit": "公开文件超过 128 MiB 下载上限。",
        "fetch-failed": "无法读取公开文件。请确认文件存在、来源允许 CORS 且地址没有重定向；也可下载后在本地打开。",
      } : {
        "invalid-url": "Use a direct public file URL without credentials, query strings or fragments.",
        "resource-limit": "The public file exceeds the 128 MiB download limit.",
        "fetch-failed": "Could not read the public file. Check availability, CORS and redirects, or download it and open locally.",
      };
      setError(messages[code]);
    } finally {
      // selectEntry advances the request id and owns its loading state.
      if (requestId === readRequestId.current) setBusy(false);
    }
  }

  async function openSamples() {
    downloadRequest.current?.abort();
    const controller = new AbortController();
    downloadRequest.current = controller;
    const requestId = ++readRequestId.current;
    setBusy(true);
    setError("");
    try {
      const files = await Promise.all(["apng", "gif", "webp", "avif"].map(async (extension) => {
        const response = await fetch(`/samples/animation/animated.${extension}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Sample unavailable");
        const blob = await response.blob();
        return new File([blob], `animated.${extension}`, { type: blob.type });
      }));
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      for (const file of files) sampleFiles.current.add(file);
      const folder = locale === "zh-CN" ? "动画样例" : "Animation samples";
      const nextEntries: WorkspaceTreeEntry[] = [
        { id: `animation-samples:${requestId}`, name: folder, displayPath: folder, depth: 0, kind: "directory", childrenLoaded: true },
        ...browserFileEntries(files).map((entry) => ({ ...entry, depth: 1, relativePath: entry.name, displayPath: `${folder}/${entry.name}` })),
      ];
      setRootDirectory(undefined);
      setEntries(nextEntries);
      await selectEntry(nextEntries[1]);
    } catch {
      if (!controller.signal.aborted && requestId === readRequestId.current) {
        controller.abort();
        setError(locale === "zh-CN" ? "样例加载失败，请重试。" : "Could not load the samples. Please try again.");
      }
    } finally {
      if (requestId === readRequestId.current) setBusy(false);
    }
  }

  async function expandDirectory(entry: Extract<WorkspaceTreeEntry, { kind: "directory" }>) {
    if (!entry.handle) return;
    try {
      const children = await directoryHandleChildren(entry, locale);
      setEntries((currentEntries) => {
        const directoryIndex = currentEntries.findIndex(
          (current) => current.id === entry.id && current.kind === "directory" && current.handle === entry.handle,
        );
        if (directoryIndex === -1) return currentEntries;
        const loadedDirectory = { ...entry, childrenLoaded: true };
        return [
          ...currentEntries.slice(0, directoryIndex),
          loadedDirectory,
          ...children,
          ...currentEntries.slice(directoryIndex + 1),
        ];
      });
    } catch {
      setError(dictionary.workspace.readFolderFailed);
    }
  }

  function checkSecureContext() {
    if (!window.isSecureContext) {
      setError(dictionary.workspace.secureContext);
      return false;
    }
    return true;
  }

  async function openFiles() {
    fileInputRef.current?.click();
  }

  async function openDirectory() {
    if (!checkSecureContext()) return;
    if (typeof window.showDirectoryPicker !== "function") {
      setError(dictionary.workspace.folderUnsupported);
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ id: "anyfile-workspace", mode: "read" });
      await loadDirectoryHandle(handle);
    } catch (pickerError) {
      if (isAbortError(pickerError)) track("file_picker_cancelled", { task_entry: currentEntry() });
      if (!isAbortError(pickerError)) setError(dictionary.workspace.pickerFailed);
    }
  }

  async function acceptDroppedHandles(items: DataTransferItemList) {
    const itemList = Array.from(items).filter((item) => item.kind === "file");
    if (!itemList.every((item) => typeof item.getAsFileSystemHandle === "function")) {
      const files = itemList.map((item) => item.getAsFile()).filter((file): file is File => Boolean(file));
      if (files.length) await loadBrowserFiles(files);
      else setError(dictionary.workspace.droppedEmpty);
      return;
    }
    if (!checkSecureContext()) return;

    const handles = (await Promise.all(itemList.map((item) => item.getAsFileSystemHandle?.()))).filter(
      (handle): handle is FileSystemHandle => Boolean(handle),
    );
    const directory = handles.find((handle): handle is FileSystemDirectoryHandle => handle.kind === "directory");
    if (directory) {
      await loadDirectoryHandle(directory);
      return;
    }
    const files = handles.filter((handle): handle is FileSystemFileHandle => handle.kind === "file");
    if (files.length) await loadFileHandles(files);
    else setError(dictionary.workspace.droppedEmpty);
  }

  const launchHandlerRef = useRef<(handles: readonly FileSystemHandle[]) => Promise<void>>(async () => {});
  useEffect(() => {
    launchHandlerRef.current = async (handles) => {
      const directory = handles.find((handle): handle is FileSystemDirectoryHandle => handle.kind === "directory");
      if (directory) {
        await loadDirectoryHandle(directory);
        return;
      }
      const files = handles.filter((handle): handle is FileSystemFileHandle => handle.kind === "file");
      if (files.length) await loadFileHandles(files);
    };
  });

  useEffect(() => {
    if (embedded || !window.launchQueue) return;
    let active = true;
    window.launchQueue.setConsumer((launchParams) => {
      if (!active || !launchParams.files?.length) return;
      void launchHandlerRef.current(launchParams.files);
    });
    return () => {
      active = false;
    };
  }, [embedded]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {embedded && <PublicFileControls locale={locale} busy={busy} embedded onOpen={openPublicFile} onCancel={cancelDownload} />}
      {busy && <p role="status" className="px-3 text-sm text-muted-foreground">{locale === "zh-CN" ? "正在读取文件…" : "Reading file…"}</p>}
      {error && (
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertTitle>{dictionary.workspace.accessErrorTitle}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div
        className={sidebarOpen
          ? "relative grid min-h-0 flex-1 overflow-hidden bg-background lg:grid-cols-[var(--workspace-sidebar-width)_minmax(0,1fr)]"
          : embedded ? "flex min-h-0 flex-1 overflow-hidden bg-background" : "relative grid min-h-0 flex-1 overflow-hidden bg-background lg:grid-cols-[0px_minmax(0,1fr)]"}
        style={{ "--workspace-sidebar-width": `min(${sidebarWidth}px, max(240px, calc(100% - 360px)))` } as CSSProperties}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void acceptDroppedHandles(event.dataTransfer.items);
        }}
      >
        {!embedded && <aside className={sidebarOpen
          ? "@container flex min-h-0 flex-col overflow-hidden bg-muted/30 lg:border-r"
          : "@container hidden min-h-0 flex-col overflow-hidden bg-muted/30 lg:flex"}>
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-1">
            <div className="flex min-w-0 items-center gap-2 text-xs leading-none font-medium text-muted-foreground">
              <span>{dictionary.workspace.files}</span>
              <span className="tabular-nums">{formatNumber(entries.filter((entry) => entry.kind === "file").length, locale)}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void openSamples()} aria-label={locale === "zh-CN" ? "打开样例" : "Open samples"}>
                {locale === "zh-CN" ? "样例" : "Samples"}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={dictionary.workspace.collapseSidebar}
                title={dictionary.workspace.collapseSidebar}
                onClick={() => setSidebarOpen(false)}
              >
                <PanelLeftCloseIcon />
              </Button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 px-2 pt-1 pb-3">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="sr-only"
              aria-label={dictionary.workspace.chooseLocalFile}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                if (files.length) void loadBrowserFiles(files);
              }}
            />
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void openFiles()}>
              <FileIcon data-icon="inline-start" className="hidden @min-[280px]:block" />
              {dictionary.common.openFile}
            </Button>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void openDirectory()}>
              <FolderOpenIcon data-icon="inline-start" className="hidden @min-[280px]:block" />
              {dictionary.common.openFolder}
            </Button>
            <Button size="xs" variant="outline" aria-expanded={linkControlsOpen} aria-controls={linkControlsId} onClick={() => setLinkControlsOpen(!linkControlsOpen)}>
              <LinkIcon data-icon="inline-start" className="hidden @min-[280px]:block" />
              {locale === "zh-CN" ? "打开链接" : "Open link"}
            </Button>
          </div>
          <div id={linkControlsId} hidden={!linkControlsOpen} className="max-h-[45%] shrink-0 overflow-auto">
            <PublicFileControls locale={locale} busy={busy} embedded={false} onOpen={openPublicFile} onCancel={cancelDownload} />
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="px-2 pb-3">
              {entries.length ? (
                <FileTree
                  entries={entries}
                  selectedId={selectedEntry?.id}
                  onSelect={(entry) => void selectEntry(entry)}
                  onExpand={expandDirectory}
                  ariaLabel={dictionary.workspace.workspaceFiles}
                />
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><FolderOpenIcon /></EmptyMedia>
                    <EmptyTitle>{dictionary.workspace.unopenedTitle}</EmptyTitle>
                    <EmptyDescription>{dictionary.workspace.unopenedDescription}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </div>
          </div>
        </aside>}
        {!embedded && sidebarOpen && (
          <WorkspaceSidebarResizer width={sidebarWidth} onWidthChange={setSidebarWidth} locale={locale} />
        )}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="relative flex flex-1 items-stretch overflow-hidden bg-muted/30">
            <ViewerHost
              locale={locale}
              dictionary={dictionary.viewer}
              file={selectedFile}
              fileSource={fileSource}
              relativePath={selectedEntry?.relativePath}
              workspace={workspace}
              emptyState={!embedded && <WorkspaceWelcome dictionary={dictionary} busy={busy} onOpen={() => void openFiles()} />}
              header={(
                <div className="flex min-w-0 items-center gap-2">
                  {!embedded && !sidebarOpen && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={dictionary.workspace.expandSidebar}
                      title={dictionary.workspace.expandSidebar}
                      onClick={() => setSidebarOpen(true)}
                    >
                      <PanelLeftOpenIcon />
                    </Button>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{selectedEntry?.displayPath ?? dictionary.workspace.preview}</p>
                    {selectedFile && <p className="truncate text-xs text-muted-foreground">{formatBytes(selectedFile.size, locale)} · {selectedFile.type || dictionary.workspace.unknownType}</p>}
                  </div>
                </div>
              )}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
