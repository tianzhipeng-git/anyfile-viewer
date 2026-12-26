import { Group } from "three";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createIfcBimPanel } from "./bim-panel";
import { parseIfcBimFromBytes } from "./step-scanner";
import type { IfcElement } from "./types";

const bimBytes = new Uint8Array(readFileSync(resolve(process.cwd(), "fixtures/bim-building.ifc")));

describe("IFC Web BIM panel", () => {
  it("renders spatial hierarchy tree, displays property sets on selection, and syncs 3D visibility", () => {
    const bim = parseIfcBimFromBytes(bimBytes);
    const elements: IfcElement[] = [
      { id: 26, name: "Ground Slab", type: "IFCSLAB", parts: [] },
      { id: 36, name: "North Wall 北墙", type: "IFCWALL", parts: [] },
      { id: 46, name: "Roof Slab", type: "IFCSLAB", parts: [] },
    ];
    const elementGroups = new Map<number, Group>([
      [26, new Group()],
      [36, new Group()],
      [46, new Group()],
    ]);
    const onVisibilityChange = vi.fn();

    const { sidebar } = createIfcBimPanel({
      bim,
      elements,
      elementGroups,
      locale: "zh-CN",
      onVisibilityChange,
    });
    document.body.append(sidebar);
    try {
      expect(sidebar.textContent).toContain("Campus Pavilion");
      expect(sidebar.textContent).toContain("Pavilion A");
      expect(sidebar.textContent).toContain("Level 1 (0)");
      expect(sidebar.textContent).toContain("Level 2 (3200)");
      expect(sidebar.textContent).toContain("North Wall 北墙");

      // Click North Wall to inspect its direct + quantity + type-inherited property sets.
      const buttons = [...sidebar.querySelectorAll<HTMLButtonElement>("button.anyfile-ifc-label")];
      const wallBtn = buttons.find((b) => b.textContent === "North Wall 北墙");
      expect(wallBtn).toBeDefined();
      wallBtn!.click();

      const propsPane = sidebar.querySelector(".anyfile-ifc-props")!;
      expect(propsPane.textContent).toContain("Pset_WallCommon");
      expect(propsPane.textContent).toContain("2HR");
      expect(propsPane.textContent).toContain("Qto_WallBaseQuantities");
      expect(propsPane.textContent).toContain("Pset_ConcreteElementGeneral");
      expect(propsPane.textContent).toContain("C30/37");
      expect(propsPane.textContent).toContain("Campus Pavilion / North Campus / Pavilion A / Level 1");

      // Uncheck Level 1 storey checkbox -> hides Ground Slab (#26) and North Wall (#36), keeps Roof Slab (#46).
      const level1Cb = sidebar.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Level 1"]');
      expect(level1Cb).not.toBeNull();
      level1Cb!.checked = false;
      level1Cb!.dispatchEvent(new Event("change"));

      expect(elementGroups.get(26)!.visible).toBe(false);
      expect(elementGroups.get(36)!.visible).toBe(false);
      expect(elementGroups.get(46)!.visible).toBe(true);
      expect(onVisibilityChange).toHaveBeenCalledTimes(1);

      // Filter tree by "Roof".
      const filterInput = sidebar.querySelector<HTMLInputElement>("input.anyfile-ifc-filter")!;
      filterInput.value = "Roof";
      filterInput.dispatchEvent(new Event("input"));
      expect(sidebar.querySelector(".anyfile-ifc-tree")!.textContent).toContain("Roof Slab");
      expect(sidebar.querySelector(".anyfile-ifc-tree")!.textContent).not.toContain("Ground Slab");

      // Click "Show all" to restore visibility.
      const showAllBtn = [...sidebar.querySelectorAll<HTMLButtonElement>("button.anyfile-ifc-btn")].find(
        (b) => b.textContent === "全显",
      )!;
      showAllBtn.click();
      expect(elementGroups.get(26)!.visible).toBe(true);
      expect(elementGroups.get(36)!.visible).toBe(true);
    } finally {
      sidebar.remove();
    }
  });
});
