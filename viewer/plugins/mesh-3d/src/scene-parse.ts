import { Mesh, Group, LoadingManager, Texture, TextureLoader, type Object3D } from "three";
import { inspectObject, disposeObject } from "@anyfile/rendering-3d";
import { checkSceneInput } from "./scene-budget";
import { streamDaeXml } from "./dae-stream";
import { extractTransferableGeometries } from "./transfer-geometry";
import type { StreamSource } from "./typed-buffers";
import type { SceneData, SceneImage } from "./scene-types";

// A loader dependency injected through Three's loader interfaces. Parsing never
// loads an image or accesses the network; the host resolves these records later.
class DeferredTextures extends TextureLoader {
  readonly images: SceneImage[] = [];
  override load(uri: string) {
    if (this.images.length >= 256) throw new RangeError("Scene texture budget");
    const texture = new Texture<HTMLImageElement>();
    this.images.push({ id: texture.uuid, uri });
    return texture;
  }
}

async function toArrayBuffer(source: StreamSource): Promise<ArrayBuffer> {
  if (source instanceof ArrayBuffer) return source;
  if (source instanceof Uint8Array) {
    if (source.byteOffset === 0 && source.byteLength === source.buffer.byteLength) {
      return source.buffer as ArrayBuffer;
    }
    return source.slice().buffer as ArrayBuffer;
  }
  return source.arrayBuffer();
}

export async function parseSceneWithTransferables(
  source: StreamSource,
  format: "fbx" | "dae",
  options?: { fetchEmbeddedTextures?: boolean },
): Promise<{ result: SceneData; transferables: Transferable[] }> {
  await checkSceneInput(source, format);
  const manager = new LoadingManager();
  manager.setURLModifier(() => { throw new Error("Scene parser network access blocked"); });
  const textures = new DeferredTextures(manager);
  manager.addHandler(/.*/, textures);
  let root: Object3D | undefined, units: string | undefined;
  try {
    if (format === "fbx") {
      const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
      const bytes = await toArrayBuffer(source);
      const scene = new FBXLoader(manager).parse(bytes, ""); root = scene;
      const scale = scene.userData.unitScaleFactor;
      // FBX UnitScaleFactor describes centimeters per source unit. A wrapper
      // preserves the imported root's scale and animation tracks.
      if (scale !== undefined && Number.isFinite(scale) && scale > 0) {
        const wrapper = new Group(); wrapper.add(scene); wrapper.scale.setScalar(scale / 100); wrapper.animations = scene.animations; root = wrapper; units = "m";
      }
    } else {
      const [{ ColladaParser }, { ColladaComposer }, streamed] = await Promise.all([
        import("three/addons/loaders/collada/ColladaParser.js"),
        import("three/addons/loaders/collada/ColladaComposer.js"),
        streamDaeXml(source),
      ]);
      class StreamingColladaParser extends ColladaParser {
        override parseSource(xml: Element) {
          for (let i = 0; i < xml.childNodes.length; i++) {
            const child = xml.childNodes[i];
            if (child.nodeType === 1 && child.nodeName === "float_array") {
              const key = child.textContent?.trim();
              const preParsed = key ? streamed.floatArrays.get(key) : undefined;
              if (preParsed) {
                let stride = 3;
                const accessors = xml.getElementsByTagName("accessor");
                if (accessors.length > 0) {
                  const s = parseInt(accessors[0].getAttribute("stride") ?? "3", 10);
                  if (Number.isFinite(s) && s > 0) stride = s;
                }
                return { array: preParsed as unknown as number[], stride };
              }
            }
          }
          return super.parseSource(xml);
        }
      }
      const parsed = new StreamingColladaParser().parse(streamed.xml);
      if (!parsed) throw new Error("Invalid COLLADA");
      if (!Number.isFinite(parsed.asset.unit) || parsed.asset.unit <= 0) throw new Error("Invalid COLLADA unit");
      const composed = new ColladaComposer(parsed.library, parsed.collada, textures, textures).compose();
      root = composed.scene; root.animations = composed.animations;
      if (parsed.asset.upAxis === "Z_UP") root.rotation.x = -Math.PI / 2;
      else if (parsed.asset.upAxis === "X_UP") root.rotation.z = Math.PI / 2;
      else if (parsed.asset.upAxis !== "Y_UP") throw new Error("Unknown COLLADA up axis");
      root.scale.multiplyScalar(parsed.asset.unit); units = "m";
    }
    let nodes = 0;
    root.traverse(object => {
      if (++nodes > 16384) throw new RangeError("Scene hierarchy budget");
      if ((object as Object3D & { isLight?: boolean }).isLight) object.visible = false;
      if (object instanceof Mesh && !object.geometry.getAttribute("normal")) object.geometry.computeVertexNormals();
    });
    inspectObject(root);
    const { geometries, transferables, restore } = extractTransferableGeometries(root);
    const json = root.toJSON() as SceneData["json"] & { images?: { url: unknown }[] };
    restore();
    // Preserve texture metadata without allowing ObjectLoader to issue requests.
    for (const image of json.images ?? []) image.url = {};
    if (options?.fetchEmbeddedTextures !== false) {
      const fetchedBlobs = new Map<string, Blob>();
      for (const image of textures.images) if (image.uri?.startsWith("blob:")) {
        let blob = fetchedBlobs.get(image.uri);
        if (!blob) {
          const response = await fetch(image.uri);
          blob = await response.blob();
          fetchedBlobs.set(image.uri, blob);
        }
        image.blob = blob;
        delete image.uri;
      }
      for (const url of fetchedBlobs.keys()) URL.revokeObjectURL(url);
    }
    return { result: { json, geometries, images: textures.images, units }, transferables };
  } finally {
    const revoked = new Set<string>();
    for (const image of textures.images) if (image.uri?.startsWith("blob:") && !revoked.has(image.uri)) {
      revoked.add(image.uri);
      URL.revokeObjectURL(image.uri);
    }
    if (root) disposeObject(root);
  }
}

export async function parseScene(
  source: StreamSource,
  format: "fbx" | "dae",
  options?: { fetchEmbeddedTextures?: boolean },
): Promise<SceneData> {
  const { result } = await parseSceneWithTransferables(source, format, options);
  return result;
}
