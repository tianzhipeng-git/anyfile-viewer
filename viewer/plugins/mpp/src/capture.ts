import { AgentError, type CaptureImageOptions, type Locale } from "@anyfile/viewer-protocol";
import {
  captureDomElementToPng,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import { copyFor } from "./messages";
import type { ProjectDocument } from "./types";

const CAPTURE_MAX_ROWS = 40;
const CAPTURE_WIDTH = 1120;
const CAPTURE_HEIGHT = 768;

const CAPTURE_STYLES = `
  .anyfile-mpp-capture { box-sizing:border-box; padding:16px; background:#fff; color:#111827; font-family:system-ui,sans-serif; font-size:12px; }
  .anyfile-mpp-capture h2 { margin:0 0 10px; font-size:15px; font-weight:600; }
  .anyfile-mpp-capture table { border-collapse:collapse; width:100%; }
  .anyfile-mpp-capture th, .anyfile-mpp-capture td { border:1px solid #d1d5db; padding:5px 8px; text-align:left; vertical-align:middle; }
  .anyfile-mpp-capture th { background:#f3f4f6; font-weight:600; }
  .anyfile-mpp-capture tr[data-summary="true"] { font-weight:600; }
  .anyfile-mpp-capture .timeline { position:relative; width:220px; height:14px; background:#eef2ff; }
  .anyfile-mpp-capture .bar { position:absolute; top:3px; height:8px; min-width:2px; background:#2563eb; }
  .anyfile-mpp-capture .empty { color:#6b7280; font-style:italic; }
`;

type MppCaptureTarget = "tasks" | "resources" | "assignments";

export function resolveMppCaptureTarget(
  project: ProjectDocument,
  target: string | undefined,
): MppCaptureTarget {
  const trimmed = target?.trim().toLowerCase() ?? "";
  if (!trimmed) {
    return project.tasks.length || !project.resources.length ? "tasks" : "resources";
  }
  if (trimmed === "tasks" || trimmed === "resources" || trimmed === "assignments") {
    return trimmed;
  }
  throw new AgentError("target-not-found", `Unknown Microsoft Project target: "${target}".`);
}

function parseTimestamp(value: string | null): number {
  return value ? Date.parse(`${value}Z`) : Number.NaN;
}

export async function captureMppTarget(
  fileName: string,
  project: ProjectDocument,
  locale: Locale,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "Microsoft Project viewer");
  const mode = resolveMppCaptureTarget(project, options.target);
  const copy = copyFor(locale);

  const container = document.createElement("div");
  container.className = "anyfile-mpp-capture";
  const heading = document.createElement("h2");
  const modeLabel = mode === "tasks" ? copy.tasks : mode === "resources" ? copy.resources : "Assignments";
  heading.textContent = `${project.name || fileName} — ${modeLabel}`;
  container.append(heading);

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  const tbody = document.createElement("tbody");

  let rowCount = 0;
  if (mode === "tasks") {
    let min = Infinity;
    let max = -Infinity;
    for (const task of project.tasks) {
      if (task.inactive) continue;
      const start = parseTimestamp(task.start);
      const finish = parseTimestamp(task.finish);
      if (Number.isFinite(start) && Number.isFinite(finish) && finish >= start) {
        min = Math.min(min, start);
        max = Math.max(max, finish);
      }
    }
    const range = Math.max(max - min, 86_400_000);
    for (const label of [copy.id, copy.wbs, copy.name, copy.start, copy.finish, copy.complete, copy.gantt]) {
      const th = document.createElement("th");
      th.textContent = label;
      headRow.append(th);
    }
    const slice = project.tasks.slice(0, CAPTURE_MAX_ROWS);
    rowCount = slice.length;
    for (const task of slice) {
      const tr = document.createElement("tr");
      tr.dataset.summary = String(task.summary);
      const cells = [
        String(task.id),
        task.wbs,
        task.name,
        task.start ?? "—",
        task.finish ?? "—",
        `${task.complete}%`,
      ];
      cells.forEach((value, idx) => {
        const td = document.createElement("td");
        td.textContent = value;
        if (idx === 2) td.style.paddingLeft = `${8 + Math.min(Math.max(0, task.level - 1), 8) * 12}px`;
        tr.append(td);
      });
      const ganttTd = document.createElement("td");
      const timeline = document.createElement("div");
      timeline.className = "timeline";
      const start = parseTimestamp(task.start);
      const finish = parseTimestamp(task.finish);
      if (!task.inactive && Number.isFinite(start) && Number.isFinite(finish) && finish >= start) {
        const bar = document.createElement("span");
        bar.className = "bar";
        bar.style.left = `${(100 * (start - min)) / range}%`;
        bar.style.width = `${Math.max(2, (100 * (finish - start)) / range)}%`;
        timeline.append(bar);
      }
      ganttTd.append(timeline);
      tr.append(ganttTd);
      tbody.append(tr);
    }
  } else if (mode === "resources") {
    for (const label of [copy.id, copy.name, copy.group, copy.resourceType, copy.units]) {
      const th = document.createElement("th");
      th.textContent = label;
      headRow.append(th);
    }
    const slice = project.resources.slice(0, CAPTURE_MAX_ROWS);
    rowCount = slice.length;
    for (const resource of slice) {
      const tr = document.createElement("tr");
      for (const value of [
        String(resource.id),
        resource.name,
        resource.group,
        resource.type,
        resource.type === "Work" ? `${resource.maxUnits}%` : "—",
      ]) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.append(td);
      }
      tbody.append(tr);
    }
  } else {
    for (const label of [copy.id, copy.name, copy.resources]) {
      const th = document.createElement("th");
      th.textContent = label;
      headRow.append(th);
    }
    const assigned = project.tasks
      .flatMap((task) => task.resources.map((resource) => [String(task.id), task.name, resource] as const))
      .slice(0, CAPTURE_MAX_ROWS);
    rowCount = assigned.length;
    for (const values of assigned) {
      const tr = document.createElement("tr");
      for (const value of values) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.append(td);
      }
      tbody.append(tr);
    }
  }

  thead.append(headRow);
  table.append(thead, tbody);
  if (rowCount === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = copy.empty;
    container.append(empty);
  } else {
    container.append(table);
  }

  const natH = Math.max(CAPTURE_HEIGHT, Math.min(1400, 96 + Math.max(1, rowCount) * 28));
  return await captureDomElementToPng(container, {
    styleText: CAPTURE_STYLES,
    natW: CAPTURE_WIDTH,
    natH,
    options,
    openSignal,
    disposed,
    label: `Microsoft Project ${mode}`,
    clone: false,
  });
}
