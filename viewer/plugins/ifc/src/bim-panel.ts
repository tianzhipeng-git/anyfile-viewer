import { selectMessages, type Locale } from "@anyfile/viewer-protocol";
import type { Group } from "three";

import { getSpatialPath } from "./bim-model";
import type { IfcBimData, IfcElement, IfcSpatialNode } from "./types";

const MAX_RENDERED_TREE_ITEMS = 600;

export interface IfcBimPanelOptions {
  readonly bim: IfcBimData;
  readonly elements: readonly IfcElement[];
  readonly elementGroups: ReadonlyMap<number, Group>;
  readonly locale: Locale;
  readonly onVisibilityChange: () => void;
}

const PANEL_STYLE = `
.anyfile-ifc-viewer{display:flex;height:100%;min-height:0;width:100%;overflow:hidden;color:var(--viewer-foreground,#222);background:var(--viewer-background,#fff);font:12px/1.4 var(--viewer-font-family,system-ui,sans-serif)}
.anyfile-ifc-sidebar{width:280px;max-width:42%;flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--viewer-border,#ddd);background:var(--viewer-surface,var(--viewer-background,#fff))}
.anyfile-ifc-sidebar[data-collapsed="true"]{width:auto;max-width:none}
.anyfile-ifc-sidebar[data-collapsed="true"] .anyfile-ifc-panes{display:none}
.anyfile-ifc-header{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--viewer-border,#ddd);flex:none}
.anyfile-ifc-header strong{font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.anyfile-ifc-btn{font:inherit;color:inherit;background:var(--viewer-background,#fff);border:1px solid var(--viewer-border,#ddd);border-radius:4px;padding:3px 7px;cursor:pointer;white-space:nowrap}
.anyfile-ifc-btn:focus-visible,.anyfile-ifc-row button:focus-visible,.anyfile-ifc-filter:focus-visible{outline:2px solid var(--viewer-accent,#2563eb);outline-offset:-1px}
.anyfile-ifc-panes{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}
.anyfile-ifc-tree-wrap{display:flex;flex-direction:column;flex:1 1 55%;min-height:0;border-bottom:1px solid var(--viewer-border,#ddd)}
.anyfile-ifc-tree-bar{display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid var(--viewer-border,#ddd);flex:none}
.anyfile-ifc-filter{flex:1;min-width:0;font:inherit;color:inherit;background:var(--viewer-background,#fff);border:1px solid var(--viewer-border,#ddd);border-radius:4px;padding:3px 6px}
.anyfile-ifc-tree{flex:1;min-height:0;overflow:auto;padding:4px 6px}
.anyfile-ifc-node{margin:1px 0}
.anyfile-ifc-row{display:flex;align-items:center;gap:4px;padding:2px 4px;border-radius:4px}
.anyfile-ifc-row[data-selected="true"]{background:color-mix(in srgb,var(--viewer-accent,#2563eb) 14%,transparent)}
.anyfile-ifc-toggle{width:16px;height:16px;padding:0;border:0;background:transparent;color:var(--viewer-muted,#666);cursor:pointer;flex:none;font:10px/1 monospace}
.anyfile-ifc-label{flex:1;min-width:0;text-align:left;border:0;background:transparent;color:inherit;font:inherit;padding:1px 2px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.anyfile-ifc-badge{font-size:10px;color:var(--viewer-muted,#666);font-family:var(--viewer-font-mono,ui-monospace,monospace);flex:none}
.anyfile-ifc-children{padding-left:14px}
.anyfile-ifc-props{flex:1 1 45%;min-height:0;overflow:auto;padding:8px}
.anyfile-ifc-props-title{font-weight:600;margin:0 0 4px;overflow-wrap:anywhere}
.anyfile-ifc-meta{font-size:11px;color:var(--viewer-muted,#666);margin:0 0 8px;overflow-wrap:anywhere}
.anyfile-ifc-pset{margin:0 0 8px;border:1px solid var(--viewer-border,#ddd);border-radius:4px;overflow:hidden}
.anyfile-ifc-pset summary{cursor:pointer;padding:4px 8px;font-weight:600;background:color-mix(in srgb,var(--viewer-foreground,#222) 4%,transparent);overflow-wrap:anywhere}
.anyfile-ifc-table{width:100%;border-collapse:collapse;font-size:11px}
.anyfile-ifc-table th,.anyfile-ifc-table td{text-align:left;padding:3px 6px;border-top:1px solid var(--viewer-border,#ddd);vertical-align:top;overflow-wrap:anywhere}
.anyfile-ifc-table th{width:45%;color:var(--viewer-muted,#666);font-weight:500}
.anyfile-ifc-empty{color:var(--viewer-muted,#666);font-size:11px;margin:4px 0}
.anyfile-ifc-viewport{flex:1;min-width:0;min-height:0;position:relative}
`;

function shortIfcType(type: string): string {
  return type.startsWith("IFC") ? type.slice(3) : type;
}

function collectDescendantElementIds(node: IfcSpatialNode, out: number[]): void {
  for (const id of node.elementIds) out.push(id);
  for (const child of node.children) collectDescendantElementIds(child, out);
}

export function createIfcBimPanel(options: IfcBimPanelOptions): {
  readonly style: HTMLStyleElement;
  readonly sidebar: HTMLElement;
} {
  const { bim, elements, elementGroups, locale, onVisibilityChange } = options;
  const copy = selectMessages(locale, {
    en: {
      panelTitle: "BIM Explorer",
      collapse: "Hide",
      expand: "BIM",
      filterPlaceholder: "Filter spatial tree…",
      showAll: "All",
      unassigned: "Unassigned elements",
      propertiesHeading: "Properties",
      noSelection: "Select a spatial node or element to inspect its BIM properties.",
      noProperties: "No attached property sets or quantities.",
      type: "Type",
      globalId: "GlobalId",
      location: "Location",
      elevation: "Elevation",
      truncatedTree: "More items omitted in tree; use filter to narrow.",
      quantityTag: "Qto",
    },
    "zh-CN": {
      panelTitle: "BIM 结构与属性",
      collapse: "收起",
      expand: "BIM",
      filterPlaceholder: "筛选空间层级或构件…",
      showAll: "全显",
      unassigned: "未归属构件",
      propertiesHeading: "属性集",
      noSelection: "选择空间节点或构件以查看 BIM 属性集。",
      noProperties: "当前对象未关联属性集或工程量。",
      type: "类型",
      globalId: "GlobalId",
      location: "空间位置",
      elevation: "标高",
      truncatedTree: "树节点较多已截断，请使用筛选框缩小范围。",
      quantityTag: "工程量",
    },
  });

  const style = document.createElement("style");
  style.textContent = PANEL_STYLE;

  const sidebar = document.createElement("aside");
  sidebar.className = "anyfile-ifc-sidebar";
  sidebar.setAttribute("aria-label", copy.panelTitle);

  const header = document.createElement("div");
  header.className = "anyfile-ifc-header";
  const titleEl = document.createElement("strong");
  titleEl.textContent = copy.panelTitle;
  const collapseBtn = document.createElement("button");
  collapseBtn.type = "button";
  collapseBtn.className = "anyfile-ifc-btn";
  collapseBtn.textContent = copy.collapse;
  collapseBtn.setAttribute("aria-expanded", "true");
  collapseBtn.onclick = () => {
    const collapsed = sidebar.dataset.collapsed === "true";
    sidebar.dataset.collapsed = collapsed ? "false" : "true";
    collapseBtn.textContent = collapsed ? copy.collapse : copy.expand;
    collapseBtn.setAttribute("aria-expanded", String(collapsed));
    titleEl.hidden = !collapsed;
  };
  header.append(titleEl, collapseBtn);

  const panes = document.createElement("div");
  panes.className = "anyfile-ifc-panes";

  const treeWrap = document.createElement("div");
  treeWrap.className = "anyfile-ifc-tree-wrap";
  const treeBar = document.createElement("div");
  treeBar.className = "anyfile-ifc-tree-bar";

  const filterInput = document.createElement("input");
  filterInput.type = "search";
  filterInput.className = "anyfile-ifc-filter";
  filterInput.placeholder = copy.filterPlaceholder;
  filterInput.setAttribute("aria-label", copy.filterPlaceholder);

  const showAllBtn = document.createElement("button");
  showAllBtn.type = "button";
  showAllBtn.className = "anyfile-ifc-btn";
  showAllBtn.textContent = copy.showAll;

  treeBar.append(filterInput, showAllBtn);
  const treeEl = document.createElement("div");
  treeEl.className = "anyfile-ifc-tree";
  treeEl.setAttribute("role", "tree");
  treeWrap.append(treeBar, treeEl);

  const propsEl = document.createElement("div");
  propsEl.className = "anyfile-ifc-props";
  propsEl.setAttribute("aria-label", copy.propertiesHeading);

  panes.append(treeWrap, propsEl);
  sidebar.append(header, panes);

  const elementById = new Map<number, IfcElement>();
  for (const el of elements) elementById.set(el.id, el);

  const assignedElementIds = new Set<number>();
  for (const root of bim.spatialRoots) {
    const ids: number[] = [];
    collectDescendantElementIds(root, ids);
    for (const id of ids) assignedElementIds.add(id);
  }
  const unassignedElements = elements.filter((el) => !assignedElementIds.has(el.id));

  let selectedId: number | null = null;
  const rowById = new Map<number, HTMLElement>();
  const checkboxByElementId = new Map<number, HTMLInputElement>();

  const setElementsVisible = (ids: readonly number[], visible: boolean): void => {
    let changed = false;
    for (const id of ids) {
      const group = elementGroups.get(id);
      if (group && group.visible !== visible) {
        group.visible = visible;
        changed = true;
      }
      const cb = checkboxByElementId.get(id);
      if (cb) cb.checked = visible;
    }
    if (changed) onVisibilityChange();
  };

  const renderProperties = (id: number | null): void => {
    propsEl.replaceChildren();
    if (id === null) {
      const empty = document.createElement("p");
      empty.className = "anyfile-ifc-empty";
      empty.textContent = copy.noSelection;
      propsEl.append(empty);
      return;
    }

    const bimInfo = bim.elements[id];
    const geomInfo = elementById.get(id);
    const name = bimInfo?.name ?? geomInfo?.name ?? `#${id}`;
    const type = bimInfo?.type ?? geomInfo?.type ?? "IFCELEMENT";

    const heading = document.createElement("div");
    heading.className = "anyfile-ifc-props-title";
    heading.textContent = `${name} (#${id})`;
    propsEl.append(heading);

    const metaLines = [`${copy.type}: ${type}`];
    if (bimInfo?.globalId) metaLines.push(`${copy.globalId}: ${bimInfo.globalId}`);
    const spatialPath = getSpatialPath(bim, id);
    if (spatialPath.length > 0) metaLines.push(`${copy.location}: ${spatialPath.join(" / ")}`);

    const meta = document.createElement("p");
    meta.className = "anyfile-ifc-meta";
    meta.textContent = metaLines.join(" · ");
    propsEl.append(meta);

    const psetIds = bimInfo?.psetIds ?? [];
    if (psetIds.length === 0) {
      const empty = document.createElement("p");
      empty.className = "anyfile-ifc-empty";
      empty.textContent = copy.noProperties;
      propsEl.append(empty);
      return;
    }

    for (const psetId of psetIds) {
      const pset = bim.propertySets[psetId];
      if (!pset) continue;
      const details = document.createElement("details");
      details.className = "anyfile-ifc-pset";
      details.open = true;

      const summary = document.createElement("summary");
      summary.textContent = pset.kind === "quantity" ? `${pset.name} (${copy.quantityTag})` : pset.name;
      details.append(summary);

      if (pset.properties.length > 0) {
        const table = document.createElement("table");
        table.className = "anyfile-ifc-table";
        const tbody = document.createElement("tbody");
        for (const prop of pset.properties) {
          const tr = document.createElement("tr");
          const th = document.createElement("th");
          th.scope = "row";
          th.textContent = prop.name;
          const td = document.createElement("td");
          td.textContent = prop.value || "—";
          tr.append(th, td);
          tbody.append(tr);
        }
        table.append(tbody);
        details.append(table);
      }
      propsEl.append(details);
    }
  };

  const selectEntity = (id: number): void => {
    if (selectedId !== null) {
      const prev = rowById.get(selectedId);
      if (prev) prev.dataset.selected = "false";
    }
    selectedId = id;
    const next = rowById.get(id);
    if (next) next.dataset.selected = "true";
    renderProperties(id);
  };

  const renderTree = (query: string): void => {
    treeEl.replaceChildren();
    rowById.clear();
    checkboxByElementId.clear();
    const needle = query.trim().toLowerCase();
    let renderedCount = 0;
    let omitted = false;

    const matchesText = (id: number, name: string, type: string): boolean => {
      if (!needle) return true;
      return (
        name.toLowerCase().includes(needle) ||
        type.toLowerCase().includes(needle) ||
        `#${id}`.includes(needle)
      );
    };

    const nodeMatches = (node: IfcSpatialNode): boolean => {
      if (matchesText(node.id, node.name, node.type)) return true;
      for (const elId of node.elementIds) {
        const info = bim.elements[elId];
        const geom = elementById.get(elId);
        if (matchesText(elId, info?.name ?? geom?.name ?? `#${elId}`, info?.type ?? geom?.type ?? "")) return true;
      }
      return node.children.some(nodeMatches);
    };

    const renderElementRow = (id: number, container: HTMLElement): void => {
      if (renderedCount >= MAX_RENDERED_TREE_ITEMS) {
        omitted = true;
        return;
      }
      const info = bim.elements[id];
      const geom = elementById.get(id);
      const name = info?.name ?? geom?.name ?? `#${id}`;
      const type = info?.type ?? geom?.type ?? "IFCELEMENT";
      if (needle && !matchesText(id, name, type)) return;

      renderedCount += 1;
      const row = document.createElement("div");
      row.className = "anyfile-ifc-row";
      row.setAttribute("role", "treeitem");
      row.dataset.selected = String(selectedId === id);
      rowById.set(id, row);

      const group = elementGroups.get(id);
      if (group) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = group.visible;
        cb.setAttribute("aria-label", name);
        cb.onchange = () => setElementsVisible([id], cb.checked);
        checkboxByElementId.set(id, cb);
        row.append(cb);
      }

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "anyfile-ifc-label";
      labelBtn.textContent = name;
      labelBtn.title = `${name} (#${id} ${type})`;
      labelBtn.onclick = () => selectEntity(id);

      const badge = document.createElement("span");
      badge.className = "anyfile-ifc-badge";
      badge.textContent = shortIfcType(type);

      row.append(labelBtn, badge);
      container.append(row);
    };

    const renderSpatialNode = (node: IfcSpatialNode, container: HTMLElement): void => {
      if (renderedCount >= MAX_RENDERED_TREE_ITEMS) {
        omitted = true;
        return;
      }
      if (needle && !nodeMatches(node)) return;

      renderedCount += 1;
      const wrap = document.createElement("div");
      wrap.className = "anyfile-ifc-node";
      wrap.setAttribute("role", "treeitem");

      const row = document.createElement("div");
      row.className = "anyfile-ifc-row";
      row.dataset.selected = String(selectedId === node.id);
      rowById.set(node.id, row);

      const hasKids = node.children.length > 0 || node.elementIds.length > 0;
      const childrenBox = document.createElement("div");
      childrenBox.className = "anyfile-ifc-children";

      if (hasKids) {
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "anyfile-ifc-toggle";
        toggle.textContent = "▾";
        toggle.setAttribute("aria-expanded", "true");
        toggle.onclick = () => {
          const open = !childrenBox.hidden;
          childrenBox.hidden = open;
          toggle.textContent = open ? "▸" : "▾";
          toggle.setAttribute("aria-expanded", String(!open));
        };
        row.append(toggle);
      }

      const descendantIds: number[] = [];
      collectDescendantElementIds(node, descendantIds);
      const visibleDescendantIds = descendantIds.filter((id) => elementGroups.has(id));
      if (visibleDescendantIds.length > 0) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = visibleDescendantIds.some((id) => elementGroups.get(id)?.visible);
        cb.setAttribute("aria-label", node.name);
        cb.onchange = () => {
          setElementsVisible(visibleDescendantIds, cb.checked);
          renderTree(filterInput.value);
        };
        row.append(cb);
      }

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "anyfile-ifc-label";
      labelBtn.textContent =
        node.elevation !== undefined ? `${node.name} (${node.elevation})` : node.name;
      labelBtn.title = `${node.name} (#${node.id} ${node.type})`;
      labelBtn.onclick = () => selectEntity(node.id);

      const badge = document.createElement("span");
      badge.className = "anyfile-ifc-badge";
      badge.textContent = shortIfcType(node.type);

      row.append(labelBtn, badge);
      wrap.append(row);

      if (hasKids) {
        for (const child of node.children) renderSpatialNode(child, childrenBox);
        for (const elId of node.elementIds) renderElementRow(elId, childrenBox);
        wrap.append(childrenBox);
      }
      container.append(wrap);
    };

    for (const root of bim.spatialRoots) renderSpatialNode(root, treeEl);

    if (unassignedElements.length > 0) {
      const matching = unassignedElements.filter((el) => matchesText(el.id, el.name, el.type));
      if (matching.length > 0) {
        const groupWrap = document.createElement("div");
        groupWrap.className = "anyfile-ifc-node";
        const row = document.createElement("div");
        row.className = "anyfile-ifc-row";
        const title = document.createElement("span");
        title.className = "anyfile-ifc-label";
        title.textContent = `${copy.unassigned} (${matching.length})`;
        row.append(title);
        const list = document.createElement("div");
        list.className = "anyfile-ifc-children";
        for (const el of matching) renderElementRow(el.id, list);
        groupWrap.append(row, list);
        treeEl.append(groupWrap);
      }
    }

    if (omitted) {
      const note = document.createElement("p");
      note.className = "anyfile-ifc-empty";
      note.textContent = copy.truncatedTree;
      treeEl.append(note);
    }
  };

  showAllBtn.onclick = () => {
    setElementsVisible([...elementGroups.keys()], true);
    renderTree(filterInput.value);
  };
  filterInput.oninput = () => renderTree(filterInput.value);

  // Pick a sensible initial selection: first element with properties, else first spatial root.
  const firstWithPsets = Object.values(bim.elements).find((el) => el.psetIds.length > 0);
  selectedId = firstWithPsets?.id ?? bim.spatialRoots[0]?.id ?? elements[0]?.id ?? null;

  renderTree("");
  renderProperties(selectedId);

  return { style, sidebar };
}
