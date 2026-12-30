import {
  ViewerError,
  abortError,
  isViewerAbortError,
  localizeText,
  type FileViewerPlugin,
  type LocalizedText,
  type OpenViewerContext,
  type ViewerController,
  type ViewerPluginManifest,
  type ViewerPreviewKind,
} from "@anyfile/viewer-protocol";

export type InspectorViewHandle = {
  readonly root: HTMLElement;
  dispose(): void | Promise<void>;
  captureImage?: ViewerController["captureImage"];
};

export type InspectorViewResult = HTMLElement | InspectorViewHandle;

export type InspectorViewerMessages = {
  readonly loading?: LocalizedText;
  readonly ready: LocalizedText;
  readonly invalid: LocalizedText;
};

export type CreateInspectorViewerOptions<TDocument> = {
  readonly manifest: ViewerPluginManifest;
  readonly messages: InspectorViewerMessages;
  /** Preview kind reported via `context.reportPreview`. Defaults to `"structure"`. */
  readonly previewKind?: ViewerPreviewKind;
  /** Parses or loads the input file into a document model. */
  readonly load: (context: OpenViewerContext) => Promise<TDocument> | TDocument;
  /** Builds the DOM view for the loaded document. */
  readonly render: (
    document: TDocument,
    context: OpenViewerContext,
  ) => Promise<InspectorViewResult> | InspectorViewResult;
  /** Optional error mapper invoked before default `ViewerError` / fallback mapping. */
  readonly mapError?: (error: unknown, context: OpenViewerContext) => ViewerError | undefined;
};

function isViewHandle(value: InspectorViewResult): value is InspectorViewHandle {
  return "root" in value && typeof value.dispose === "function";
}

/**
 * Creates a standard read-only Inspector `FileViewerPlugin` with unified progress, abort,
 * mount/dispose lifecycle, error normalization, and automatic `reportPreview` reporting.
 */
export function createInspectorViewer<TDocument>(
  options: CreateInspectorViewerOptions<TDocument>,
): FileViewerPlugin {
  const previewKind = options.previewKind ?? "structure";

  async function open(context: OpenViewerContext): Promise<ViewerController> {
    const { container, file, locale, reportPreview, reportProgress, signal } = context;
    let view: InspectorViewHandle | undefined;
    let disposed = false;

    const dispose = (): void | Promise<void> => {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener("abort", onAbort);
      return view?.dispose();
    };
    const onAbort = () => {
      void dispose();
    };

    try {
      if (signal.aborted) throw abortError();
      if (options.messages.loading) {
        reportProgress({
          stage: "loading",
          message: localizeText(options.messages.loading, locale),
          loaded: 0,
          total: file.size,
        });
      }

      const document = await options.load(context);
      if (signal.aborted) throw abortError();

      const rendered = await options.render(document, context);
      view = isViewHandle(rendered)
        ? rendered
        : { root: rendered, dispose: () => rendered.remove() };
      if (signal.aborted) throw abortError();

      container.append(view.root);
      signal.addEventListener("abort", onAbort, { once: true });
      reportProgress({
        stage: "ready",
        message: localizeText(options.messages.ready, locale),
        loaded: file.size,
        total: file.size,
      });
      reportPreview?.({ outcome: "success", kind: previewKind });

      return {
        dispose,
        ...(view.captureImage ? { captureImage: view.captureImage } : {}),
      };
    } catch (error) {
      await dispose();
      if (isViewerAbortError(error)) throw error;
      const mapped = options.mapError?.(error, context);
      if (mapped) throw mapped;
      if (error instanceof ViewerError) throw error;
      throw new ViewerError("invalid-file", localizeText(options.messages.invalid, locale), {
        cause: error,
      });
    }
  }

  return { manifest: options.manifest, open };
}
