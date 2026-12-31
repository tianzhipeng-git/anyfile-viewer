export interface PhotoshopDocumentInfo {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colorMode: string;
  readonly layerCount: number;
  readonly visibleLayerCount: number;
  readonly previewWidth?: number;
  readonly previewHeight?: number;
}

export interface PhotoshopLayerSummary {
  readonly name: string;
  readonly depth: number;
  readonly visible: boolean;
  readonly isGroup: boolean;
  readonly opacity: number;
  readonly blendMode?: string;
  readonly left?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly text?: string;
}

export type PhotoshopWorkerRequest = {
  readonly type: "decode";
  readonly id: number;
  readonly file: File;
};

export type PhotoshopWorkerResponse =
  | {
    readonly type: "decoded";
    readonly id: number;
    readonly info: PhotoshopDocumentInfo;
    readonly rgba: Uint8ClampedArray<ArrayBuffer>;
    readonly layers: readonly PhotoshopLayerSummary[];
  }
  | { readonly type: "error"; readonly id: number; readonly code: "invalid-file" | "resource-limit"; readonly message: string };
