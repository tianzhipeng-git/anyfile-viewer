import { AgentError, type CaptureImageOptions } from "@anyfile/viewer-protocol";
import {
  captureDomElementToPng,
  collectStyleText,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import type { IworkModel } from "./model";
import type { IworkCopy } from "./ui";

const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 640;

type ResolvedTarget =
  | { readonly kind: "preview" }
  | { readonly kind: "section"; readonly index: number };

export function resolveIworkCaptureTarget(
  model: IworkModel,
  previewUrl: string | undefined,
  target: string | undefined,
): ResolvedTarget {
  const trimmed = target?.trim() ?? "";
  if (!trimmed) {
    if (model.sections.length > 0) return { kind: "section", index: 0 };
    if (previewUrl) return { kind: "preview" };
    throw new AgentError("target-not-found", "iWork document has no renderable sections.");
  }
  if (trimmed === "preview") {
    if (previewUrl) return { kind: "preview" };
    throw new AgentError("target-not-found", 'iWork target "preview" is unavailable.');
  }
  const byRole = model.sections.findIndex((section) => section.role === trimmed);
  if (byRole >= 0) return { kind: "section", index: byRole };

  const match = /^(?:(?:slide|section|page):)?([1-9]\d*)$/.exec(trimmed);
  const index = Number(match?.[1] ?? Number.NaN);
  if (index >= 1 && index <= model.sections.length) {
    return { kind: "section", index: index - 1 };
  }
  throw new AgentError("target-not-found", `iWork target "${target}" not found.`);
}

export async function captureIworkTarget(
  shellRoot: HTMLElement,
  model: IworkModel,
  previewUrl: string | undefined,
  images: ReadonlyMap<string, string>,
  copy: IworkCopy,
  options: CaptureImageOptions,
  openSignal: AbortSignal,
  disposed: () => boolean,
): Promise<Blob> {
  validateCaptureOptions(options, openSignal, disposed(), "iWork viewer");
  const resolved = resolveIworkCaptureTarget(model, previewUrl, options.target);

  const wrapper = document.createElement("div");
  wrapper.className = "anyfile-iwork__page";
  wrapper.style.padding = "20px";
  wrapper.style.background = "#ffffff";
  wrapper.style.color = "#111827";
  wrapper.style.fontFamily = "system-ui, sans-serif";

  if (resolved.kind === "preview" && previewUrl) {
    const img = document.createElement("img");
    img.className = "anyfile-iwork__preview";
    img.src = previewUrl;
    img.alt = copy.preview;
    wrapper.append(img);
  } else if (resolved.kind === "section") {
    const section = model.sections[resolved.index]!;
    const heading = document.createElement("h2");
    heading.style.margin = "0 0 12px";
    heading.style.fontSize = "16px";
    heading.textContent =
      model.app === "keynote"
        ? copy.slide(resolved.index + 1)
        : section.role === "body"
          ? copy.body
          : copy.textBoxes;
    wrapper.append(heading);

    const slideImage = section.image ? images.get(section.image) : undefined;
    if (slideImage) {
      const img = document.createElement("img");
      img.src = slideImage;
      img.alt = heading.textContent;
      img.style.maxWidth = "100%";
      img.style.marginBottom = "12px";
      wrapper.append(img);
    }

    if (section.paragraphs.length > 0) {
      for (const paragraph of section.paragraphs) {
        const p = document.createElement("p");
        p.style.margin = "0 0 8px";
        p.style.whiteSpace = "pre-wrap";
        p.textContent = paragraph;
        wrapper.append(p);
      }
    } else {
      const empty = document.createElement("p");
      empty.className = "anyfile-iwork__empty";
      empty.textContent = model.app === "keynote" ? copy.emptySlide : copy.noText;
      wrapper.append(empty);
    }

    if (section.notes.length > 0) {
      const notes = document.createElement("div");
      notes.className = "anyfile-iwork__notes";
      const label = document.createElement("strong");
      label.textContent = copy.notes;
      notes.append(label);
      for (const note of section.notes) {
        const p = document.createElement("p");
        p.textContent = note;
        notes.append(p);
      }
      wrapper.append(notes);
    }
  }

  return await captureDomElementToPng(wrapper, {
    styleText: collectStyleText(shellRoot),
    natW: DEFAULT_WIDTH,
    natH: model.app === "keynote" ? DEFAULT_HEIGHT : 1056,
    options,
    openSignal,
    disposed,
    label: "iWork section",
    clone: false,
  });
}
