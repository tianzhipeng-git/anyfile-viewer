import type { Object3DJSON } from "three";
import type { TransferableGeometry } from "./transfer-geometry";

export interface SceneImage { id: string; uri?: string; blob?: Blob }
export interface SceneData {
  json: Object3DJSON;
  geometries?: TransferableGeometry[];
  images: SceneImage[];
  units?: string;
}
