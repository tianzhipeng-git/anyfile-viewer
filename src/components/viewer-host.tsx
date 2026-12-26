"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertCircleIcon, AlertTriangleIcon, ArrowLeftIcon, ChevronRightIcon, CircleIcon, FileSearchIcon, LoaderCircleIcon } from "lucide-react";
import {
  ViewerError,
  findViewerRegistrations,
  interpolate,
  isViewerAbortError,
  manifestName,
  normalizeViewerError,
  resolveViewerRegistrations,
  validateLoadedPlugin,
  type ResolvedViewerRegistration,
  type ViewerController,
  type ViewerRegistryEntry,
  type WorkspaceReader,
  type Locale,
} from "@anyfile/viewer-protocol";

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { FeedbackTrigger } from "@/components/feedback/feedback-provider";
import { createOpenAttempt, currentEntry, type FileSource, type HexFallbackReason, type OpenAttempt } from "@/lib/analytics/events";
import { detectFileMagic } from "@/lib/analytics/magic";
import { viewerRegistrations } from "@/lib/viewer-registrations";
import type { AppDictionary } from "@/i18n/types";

type ViewerSession = { stop(): Promise<void> };
type ViewerStatus = "idle" | "loading" | "active" | "error";
type ViewerRoutingResult = {
  readonly file: File;
  readonly fileSource: FileSource;
  readonly workspace?: WorkspaceReader;
  readonly candidates: ResolvedViewerRegistration[];
  readonly probeErrored: boolean;
  readonly error?: string;
  readonly attempt: OpenAttempt;
};

function SupportLevelBadge({
  description,
  label,
  level,
  variant,
}: {
  description: string;
  label: string;
  level: number;
  variant: "supportLow" | "supportPartial" | "supportStrong";
}) {
  const tooltipId = useId();
  const [dismissed, setDismissed] = useState(false);

  return (
    <span className="group/support-tooltip relative inline-flex">
      <Badge
        render={(
          <button
            type="button"
            aria-describedby={tooltipId}
            aria-label={label}
            className="cursor-help"
            onFocus={() => setDismissed(false)}
            onPointerEnter={() => setDismissed(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDismissed(true);
            }}
          />
        )}
        variant={variant}
      >
        <CircleIcon className="fill-current" aria-hidden="true" />
        Lv. {level}
      </Badge>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none invisible absolute top-[calc(100%+0.375rem)] right-0 z-50 inline-flex w-max max-w-72 origin-top-right -translate-y-2 scale-95 flex-col gap-1 rounded-md bg-foreground px-3 py-1.5 text-xs text-background opacity-0 shadow-md transition-[opacity,transform,visibility] duration-150 group-hover/support-tooltip:visible group-hover/support-tooltip:translate-y-0 group-hover/support-tooltip:scale-100 group-hover/support-tooltip:opacity-100 group-focus-within/support-tooltip:visible group-focus-within/support-tooltip:translate-y-0 group-focus-within/support-tooltip:scale-100 group-focus-within/support-tooltip:opacity-100 motion-reduce:transition-none"
        style={dismissed ? { visibility: "hidden", opacity: 0, transform: "translateY(-0.5rem) scale(0.95)" } : undefined}
      >
        <span aria-hidden="true" className="absolute -top-1 right-4 size-2 rotate-45 bg-foreground" />
        <span aria-hidden="true" className="font-semibold">{label}</span>
        <span className="opacity-80">{description}</span>
      </span>
    </span>
  );
}

export function resolveHexFallbackReason<T extends ViewerRegistryEntry>(
  fileName: string,
  registrations: readonly T[],
  resolvedCandidates: readonly ResolvedViewerRegistration<T>[],
  hasWorkspace: boolean,
  probeErrored = false,
): HexFallbackReason {
  if (resolvedCandidates.some(({ registration }) => registration.manifest.id !== "hex-viewer")) {
    return "user-selected";
  }
  const matchedByName = findViewerRegistrations(fileName, registrations)
    .filter(({ manifest }) => manifest.id !== "hex-viewer");
  if (matchedByName.length === 0) return "unsupported-format";
  if (!hasWorkspace && matchedByName.every(({ manifest }) => manifest.workspaceAccess === "required")) {
    return "workspace-required";
  }
  return probeErrored ? "probe-error" : "probe-rejected";
}

export function resolveViewerErrorMessage(
  error: unknown,
  fallbackMessage: string,
  offlineMessage: string,
  offline: boolean = typeof navigator !== "undefined" && !navigator.onLine,
): { readonly viewerError: ViewerError; readonly message: string } {
  const viewerError = normalizeViewerError(error, fallbackMessage);
  const likelyUncachedOffline =
    !(error instanceof ViewerError)
    || viewerError.code === "open-failed"
    || viewerError.code === "unsupported-environment"
    || viewerError.code === "runtime-unavailable";
  return {
    viewerError,
    message: offline && likelyUncachedOffline ? offlineMessage : viewerError.message,
  };
}

const MAX_NESTED_PREVIEW_DEPTH = 4;

type NestedFileFrame = {
  readonly file: File;
  readonly label: string;
};

type NestedStackState = {
  readonly rootFile?: File;
  readonly frames: readonly NestedFileFrame[];
};

export function pushNestedFrame(
  state: NestedStackState,
  rootFile: File | undefined,
  frame: NestedFileFrame,
  maxDepth = MAX_NESTED_PREVIEW_DEPTH,
): NestedStackState {
  const base = state.rootFile === rootFile ? state.frames : [];
  if (base.length >= maxDepth) return { rootFile, frames: base };
  return { rootFile, frames: [...base, frame] };
}

export function ViewerHost({
  file,
  header,
  emptyState,
  relativePath,
  workspace,
  locale,
  dictionary,
  fileSource = "user",
}: {
  file?: File;
  fileSource?: FileSource;
  header: ReactNode;
  emptyState?: ReactNode;
  relativePath?: string;
  workspace?: WorkspaceReader;
  locale: Locale;
  dictionary: AppDictionary["viewer"];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const usedAttempts = useRef(new WeakSet<OpenAttempt>());
  const sessionRef = useRef<ViewerSession | undefined>(undefined);
  const [registrationId, setRegistrationId] = useState("");
  const [status, setStatus] = useState<ViewerStatus>("idle");
  const [message, setMessage] = useState("");
  const [routingResult, setRoutingResult] = useState<ViewerRoutingResult>();
  const [nestedState, setNestedState] = useState<NestedStackState>({ rootFile: file, frames: [] });
  const nestedFrames = nestedState.rootFile === file ? nestedState.frames : [];
  const activeFile = nestedFrames.at(-1)?.file ?? file;
  const activeRelativePath = nestedFrames.length > 0 ? undefined : relativePath;
  const activeWorkspace = nestedFrames.length > 0 ? undefined : workspace;
  const currentRoutingResult = routingResult && routingResult.file === activeFile && routingResult.fileSource === fileSource && routingResult.workspace === activeWorkspace
    ? routingResult
    : undefined;
  const isRouting = Boolean(activeFile && !currentRoutingResult);
  const candidates = currentRoutingResult?.candidates ?? [];
  const selectedCandidate = candidates.find(({ registration }) => registration.manifest.id === registrationId) ?? candidates[0];
  const registration = selectedCandidate?.registration;
  const supportLevel = selectedCandidate?.supportLevel
    ?? (activeFile && currentRoutingResult && !currentRoutingResult.error ? 0 : undefined);
  const supportLevelBadgeVariant = supportLevel !== undefined && supportLevel <= 1
    ? "supportLow"
    : supportLevel === 2
      ? "supportPartial"
      : "supportStrong";
  const usesFallbackHexViewer = candidates.length === 1 && registration?.manifest.id === "hex-viewer";

  const navigateNestedDepth = (depth: number) => {
    setRegistrationId("");
    setNestedState({ rootFile: file, frames: nestedFrames.slice(0, Math.max(0, depth)) });
  };

  useEffect(() => {
    if (!activeFile) return;

    const abortController = new AbortController();
    const attempt = createOpenAttempt(activeFile, fileSource, currentEntry());
    const onPageHide = () => attempt.stop("pagehide");
    window.addEventListener("pagehide", onPageHide);
    let probeErrored = false;

    void resolveViewerRegistrations(activeFile, viewerRegistrations, {
      signal: abortController.signal,
      workspace: activeWorkspace,
      onProbeError(registration) {
        if (registration.manifest.id !== "hex-viewer") probeErrored = true;
      },
    }).then((resolvedCandidates) => {
      if (abortController.signal.aborted) return;
      setRoutingResult({ file: activeFile, fileSource, workspace: activeWorkspace, candidates: resolvedCandidates, probeErrored, attempt });
      if (!resolvedCandidates.length) attempt.fail("no-viewer");
      setStatus(resolvedCandidates.length > 0 ? "loading" : "idle");
      setMessage(resolvedCandidates.length > 0 ? dictionary.loadingViewer : "");
    }).catch((error: unknown) => {
      if (abortController.signal.aborted || isViewerAbortError(error)) return;
      const { viewerError, message: messageText } = resolveViewerErrorMessage(
        error,
        dictionary.detectionFailed,
        dictionary.offlineUncached,
      );
      attempt.fail(viewerError.code);
      setRoutingResult({ file: activeFile, fileSource, workspace: activeWorkspace, candidates: [], probeErrored, error: messageText, attempt });
    });

    return () => {
      window.removeEventListener("pagehide", onPageHide);
      abortController.abort();
      attempt.stop();
    };
  }, [activeFile, activeWorkspace, dictionary.detectionFailed, dictionary.loadingViewer, dictionary.offlineUncached, fileSource]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const previousSession = sessionRef.current;

    if (!activeFile || !registration) {
      sessionRef.current = undefined;
      void previousSession?.stop().then(() => {
        if (!sessionRef.current) container.replaceChildren();
      });
      return;
    }

    const abortController = new AbortController();
    let attempt: OpenAttempt | undefined;
    let controller: ViewerController | undefined;
    let stopOperation: Promise<void> | undefined;
    const onPageHide = () => attempt?.stop("pagehide");
    window.addEventListener("pagehide", onPageHide);
    const session: ViewerSession = {
      stop() {
        if (!stopOperation) {
          stopOperation = (async () => {
            window.removeEventListener("pagehide", onPageHide);
            attempt?.stop();
            abortController.abort();
            await operation.catch(() => undefined);
            await controller?.dispose();
            if (sessionRef.current === session) {
              container.replaceChildren();
            }
          })();
        }
        return stopOperation;
      },
    };
    sessionRef.current = session;

    const operation = (async () => {
      await previousSession?.stop();
      if (abortController.signal.aborted) return;
      const routedAttempt = currentRoutingResult!.attempt;
      attempt = usedAttempts.current.has(routedAttempt)
        ? createOpenAttempt(activeFile, fileSource, currentEntry())
        : routedAttempt;
      usedAttempts.current.add(routedAttempt);
      let fallbackReason: HexFallbackReason | undefined = registration.manifest.id === "hex-viewer"
        ? resolveHexFallbackReason(activeFile.name, viewerRegistrations, currentRoutingResult!.candidates, Boolean(activeWorkspace), currentRoutingResult!.probeErrored)
        : undefined;
      if (fallbackReason === "probe-rejected") {
        const magic = await detectFileMagic(activeFile, abortController.signal);
        if (abortController.signal.aborted) return;
        fallbackReason = `probe-rejected:${magic}`;
      }
      attempt.selectPlugin(registration.manifest.id, fallbackReason);
      container.replaceChildren();
      setStatus("loading");
      setMessage(interpolate(dictionary.loadingNamedViewer, { name: manifestName(registration.manifest, locale) }));

      if (registration.manifest.workspaceAccess === "required" && !activeWorkspace) {
        throw new ViewerError("missing-related-file", dictionary.workspaceRequired);
      }
      const plugin = await registration.load();
      validateLoadedPlugin(registration, plugin);
      if (abortController.signal.aborted) return;
      controller = await plugin.open({
        file: activeFile,
        relativePath: activeRelativePath,
        workspace: activeWorkspace,
        container,
        signal: abortController.signal,
        locale,
        openNestedFile: nestedFrames.length < MAX_NESTED_PREVIEW_DEPTH
          ? (request) => {
              if (abortController.signal.aborted || sessionRef.current !== session) return;
              setRegistrationId("");
              setNestedState((current) => pushNestedFrame(
                current,
                file,
                { file: request.file, label: request.label || request.file.name },
              ));
            }
          : undefined,
        reportInteraction(interaction) {
          if (!abortController.signal.aborted && sessionRef.current === session) attempt?.interact(interaction);
        },
        reportPreview(result) {
          if (!abortController.signal.aborted && sessionRef.current === session) attempt?.report(result);
        },
        reportProgress(progress) {
          if (!abortController.signal.aborted && sessionRef.current === session) {
            setStatus("loading");
            setMessage(progress.message ?? progress.stage);
          }
        },
      });
      if (!abortController.signal.aborted && sessionRef.current === session) {
        attempt?.initialized();
        setStatus("active");
      }
    })().catch((error: unknown) => {
      if (abortController.signal.aborted || isViewerAbortError(error)) return;
      container.replaceChildren();
      if (sessionRef.current === session) {
        const { viewerError, message: messageText } = resolveViewerErrorMessage(
          error,
          dictionary.openFailedFallback,
          dictionary.offlineUncached,
        );
        attempt?.fail(viewerError.code);
        setStatus("error");
        setMessage(messageText);
      }
    });

    return () => {
      void session.stop();
    };
  }, [activeFile, activeRelativePath, activeWorkspace, currentRoutingResult, dictionary, file, fileSource, locale, nestedFrames.length, registration]);

  const visibleStatus = !activeFile
    ? "idle"
    : isRouting
      ? "loading"
      : currentRoutingResult?.error
        ? "error"
        : registration
          ? status
          : "idle";
  const visibleMessage = visibleStatus === "idle"
    ? ""
    : isRouting
      ? dictionary.detecting
      : currentRoutingResult?.error ?? message;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="flex min-h-14 items-center justify-between gap-4 border-b bg-background px-4 sm:px-6">
        {header}
        {supportLevel !== undefined && (
          <div className="flex shrink-0 items-center gap-2">
            {candidates.length > 1 && (
              <label className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
                {dictionary.viewerLabel}
                <select
                  className="h-8 rounded-md border bg-background px-2 text-foreground"
                  value={registration?.manifest.id ?? ""}
                  onChange={(event) => setRegistrationId(event.target.value)}
                >
                  {candidates.map(({ registration: candidate }) => (
                    <option key={candidate.manifest.id} value={candidate.manifest.id}>{manifestName(candidate.manifest, locale)}</option>
                  ))}
                </select>
              </label>
            )}
            <SupportLevelBadge
              level={supportLevel}
              label={interpolate(dictionary.supportLevelLabel, { level: supportLevel })}
              description={dictionary.supportLevelDescriptions[supportLevel]}
              variant={supportLevelBadgeVariant}
            />
          </div>
        )}
      </div>
      {nestedFrames.length > 0 && file && (
        <nav
          aria-label={dictionary.nestedBreadcrumbLabel}
          className="flex min-h-10 flex-wrap items-center gap-1.5 border-b bg-muted/40 px-4 py-1.5 text-xs sm:px-6"
        >
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted"
            onClick={() => navigateNestedDepth(nestedFrames.length - 1)}
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
            {dictionary.nestedBack}
          </button>
          <button
            type="button"
            className="max-w-48 truncate rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => navigateNestedDepth(0)}
          >
            {file.name}
          </button>
          {nestedFrames.map((frame, index) => {
            const isLast = index === nestedFrames.length - 1;
            return (
              <span key={`${index}:${frame.label}`} className="inline-flex min-w-0 items-center gap-1">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                {isLast ? (
                  <span className="max-w-72 truncate font-medium text-foreground" aria-current="page">{frame.label}</span>
                ) : (
                  <button
                    type="button"
                    className="max-w-48 truncate rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => navigateNestedDepth(index + 1)}
                  >
                    {frame.label}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {usesFallbackHexViewer && visibleStatus === "active" && (
          <div className="flex-none p-3 sm:px-4">
            <Alert>
              <AlertTriangleIcon />
              <AlertTitle>{dictionary.fallbackTitle}</AlertTitle>
              <AlertDescription>
                <span>{dictionary.fallbackDescription}</span>
                <span className="mt-1 block">{dictionary.fallbackInvite}</span>
                <span className="mt-2 block"><FeedbackTrigger /></span>
              </AlertDescription>
            </Alert>
          </div>
        )}
        <div
          ref={containerRef}
          className="viewer-container min-h-0 flex-1 overflow-auto"
          style={{
            "--viewer-background": "var(--background)",
            "--viewer-foreground": "var(--foreground)",
            "--viewer-surface": "var(--muted)",
            "--viewer-muted": "var(--muted-foreground)",
            "--viewer-border": "var(--border)",
            "--viewer-accent": "var(--primary)",
            "--viewer-accent-foreground": "var(--primary-foreground)",
            "--viewer-danger": "var(--destructive)",
            "--viewer-warning": "var(--support-partial)",
            "--viewer-success": "var(--support-strong)",
            "--viewer-font-family": "var(--font-system)",
            "--viewer-font-mono": "var(--font-monospace)",
          } as React.CSSProperties}
        />
        {visibleStatus !== "active" && (
          <div className="absolute inset-0 grid place-items-center overflow-auto p-6">
            {!activeFile && emptyState ? emptyState : <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  {visibleStatus === "loading" ? <LoaderCircleIcon className="animate-spin" /> : visibleStatus === "error" ? <AlertCircleIcon /> : <FileSearchIcon />}
                </EmptyMedia>
                {activeFile ? (
                  <EmptyTitle>{visibleStatus === "loading" ? dictionary.openingTitle : visibleStatus === "error" ? dictionary.failedTitle : dictionary.noViewerTitle}</EmptyTitle>
                ) : (
                  <h1 className="font-heading text-sm font-medium tracking-tight">{dictionary.selectTitle}</h1>
                )}
                <EmptyDescription>
                  {visibleMessage || (activeFile ? interpolate(dictionary.noPlugin, { extension: activeFile.name.split(".").pop()?.toLowerCase() || "unknown" }) : dictionary.selectDescription)}
                </EmptyDescription>
              </EmptyHeader>
              {activeFile && visibleStatus === "error" && (
                <div className="flex flex-col items-center gap-3 px-6 text-center">
                  <p className="max-w-prose text-sm text-muted-foreground">{dictionary.failureInvite}</p>
                  <FeedbackTrigger />
                </div>
              )}
            </Empty>}
          </div>
        )}
      </div>
    </div>
  );
}
