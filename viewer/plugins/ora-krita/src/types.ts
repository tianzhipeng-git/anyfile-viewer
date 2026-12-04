/** A node in the layer tree. `group` nodes carry nested `children`. */
export type LayerNode = {
  readonly name: string;
  readonly visible: boolean;
  /** 0–1 opacity. */
  readonly opacity: number;
  /** Composite / blend mode label, when the source declares one. */
  readonly blendMode?: string;
  readonly kind: "layer" | "group";
  readonly children?: readonly LayerNode[];
};

export type LayerTree = {
  readonly format: "ora" | "kra";
  readonly width: number;
  readonly height: number;
  readonly layers: readonly LayerNode[];
};

export function countLayers(nodes: readonly LayerNode[]): { total: number; visible: number } {
  let total = 0;
  let visible = 0;
  for (const node of nodes) {
    total += 1;
    if (node.visible) visible += 1;
    if (node.children) {
      const nested = countLayers(node.children);
      total += nested.total;
      visible += nested.visible;
    }
  }
  return { total, visible };
}
