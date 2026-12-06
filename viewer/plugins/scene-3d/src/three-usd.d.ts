declare module "three/addons/loaders/usd/USDAParser.js" {
  export class USDAParser {
    parseData(text: string): Record<string, unknown>;
  }
}

declare module "three/addons/loaders/usd/USDCParser.js" {
  export class USDCParser {
    parseData(buffer: ArrayBuffer): Record<string, unknown>;
  }
}

declare module "three/addons/loaders/usd/USDComposer.js" {
  import type { Group, LoadingManager, Texture, Wrapping } from "three";
  export class USDComposer {
    constructor(manager?: LoadingManager);
    texturePromises: Promise<unknown>[];
    compose(
      rootData: Record<string, unknown>,
      assets: Record<string, unknown>,
      variants?: Record<string, unknown>,
      basePath?: string,
    ): Group;
    _createTextureFromData(
      data: unknown,
      textureAttrs?: Record<string, unknown>,
      transformAttrs?: Record<string, unknown>,
    ): Texture | null;
    _getWrapMode(mode: unknown): Wrapping;
    _applyTextureTransforms(texture: Texture, transformAttrs?: Record<string, unknown>): void;
  }
}
