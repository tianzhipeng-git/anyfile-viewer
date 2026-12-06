import { Group, Texture, type Wrapping } from "three";
import { USDComposer } from "three/addons/loaders/usd/USDComposer.js";
import { abortError, ViewerError } from "@anyfile/viewer-protocol";
import type { ParsedUsdScene, ParsedUsdTexture } from "./types";

interface UsdComposerInternal {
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

function registerPathAliases(
  assets: Record<string, unknown>,
  entryPath: string,
  rootDir: string,
  value: unknown,
): void {
  assets[entryPath] = value;
  if (rootDir && entryPath.startsWith(`${rootDir}/`)) {
    assets[entryPath.slice(rootDir.length + 1)] = value;
  }
}

/**
 * Composes a parsed OpenUSD scene into a Three.js Group.
 * Guarantees zero external/network URL requests by passing empty basePath and
 * overriding texture creation to only decode pre-validated in-memory PNG/JPEG bytes.
 */
export async function composeUsdScene(
  parsed: ParsedUsdScene,
  options: { decodeTextures: boolean; signal?: AbortSignal },
): Promise<Group> {
  if (options.signal?.aborted) throw abortError();

  const lastSlash = parsed.rootLayerPath.lastIndexOf("/");
  const rootDir = lastSlash >= 0 ? parsed.rootLayerPath.slice(0, lastSlash) : "";
  const assets: Record<string, unknown> = {};

  for (const [subPath, layerData] of Object.entries(parsed.subLayers)) {
    registerPathAliases(assets, subPath, rootDir, layerData);
  }

  const textureByBytes = new Map<Uint8Array<ArrayBuffer>, ParsedUsdTexture>();
  if (options.decodeTextures) {
    for (const tex of parsed.textures) {
      textureByBytes.set(tex.bytes, tex);
      registerPathAliases(assets, tex.path, rootDir, tex.bytes);
    }
  }

  const composer = new USDComposer() as unknown as UsdComposerInternal;
  const signal = options.signal;

  // Override texture decoding so string URLs are never fetched and only validated PNG/JPEG bytes are decoded.
  composer._createTextureFromData = (data, textureAttrs, transformAttrs) => {
    if (!options.decodeTextures || !(data instanceof Uint8Array)) return null;
    const meta = textureByBytes.get(data as Uint8Array<ArrayBuffer>);
    if (!meta) return null;

    const texture = new Texture();
    const applySettings = () => {
      if (textureAttrs) {
        texture.wrapS = composer._getWrapMode(textureAttrs["inputs:wrapS"]);
        texture.wrapT = composer._getWrapMode(textureAttrs["inputs:wrapT"]);
      }
      composer._applyTextureTransforms(texture, transformAttrs);
      texture.needsUpdate = true;
    };

    const blob = new Blob([meta.bytes], { type: meta.mimeType });
    if (typeof createImageBitmap === "function") {
      composer.texturePromises.push(
        createImageBitmap(blob)
          .then((bitmap) => {
            if (signal?.aborted) {
              bitmap.close();
              return;
            }
            texture.image = bitmap;
            applySettings();
          })
          .catch(() => undefined),
      );
      return texture;
    }

    if (typeof Image !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      composer.texturePromises.push(
        new Promise<void>((resolve) => {
          image.onload = () => {
            URL.revokeObjectURL(url);
            if (!signal?.aborted) {
              texture.image = image;
              applySettings();
            }
            resolve();
          };
          image.onerror = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          image.src = url;
        }),
      );
      return texture;
    }

    return null;
  };

  let group: Group;
  try {
    // Pass empty basePath ("") so USDComposer never attempts relative URL fetches.
    group = composer.compose(parsed.rootLayer, assets, {}, "");
  } catch (error) {
    throw new ViewerError("invalid-file", "Failed to compose OpenUSD 3D scene.", { cause: error });
  }

  if (composer.texturePromises.length > 0) {
    await Promise.all(composer.texturePromises);
  }
  if (signal?.aborted) throw abortError();
  return group;
}
