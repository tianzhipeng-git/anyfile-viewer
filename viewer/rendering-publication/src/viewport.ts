import { ViewerError, abortError, type CaptureImageOptions, type Locale } from "@anyfile/viewer-protocol";
import {
  captureDomElementToPng,
  collectStyleText,
  combineCaptureSignal,
  parseIndexedCaptureTarget,
  validateCaptureOptions,
} from "@anyfile/viewer-rendering/capture";
import { createPublicationSidebar } from "./sidebar";
import type { PublicationSource, SafeChapter } from "./types";
import { button, publicationCopy, select } from "./ui";
export function createPublicationViewport(
  root: HTMLElement,
  book: PublicationSource,
  locale: Locale,
  copy = publicationCopy(locale),
) {
  root.classList.add("anyfile-publication-reader");
  const title = document.createElement("span");
  title.textContent = [book.title, book.author].filter(Boolean).join(" · ");
  const toolbar = document.createElement("div");
  toolbar.className = "anyfile-publication-reader__toolbar";
  const viewport = document.createElement("div");
  viewport.className = "anyfile-publication-reader__viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", book.title || copy.contents);
  const style = document.createElement("style");
  style.textContent = `
.anyfile-publication-reader{height:100%;min-height:0;width:100%;display:flex;flex-direction:column;overflow:hidden;color:var(--viewer-foreground);background:var(--viewer-background);font-family:var(--viewer-font-family)}
.anyfile-publication-reader__toolbar{display:flex;flex-wrap:wrap;gap:8px;padding:10px;border-bottom:1px solid var(--viewer-border);flex:none}
.anyfile-publication-reader__toolbar select{max-width:240px}.anyfile-publication-reader__toolbar button,.anyfile-publication-reader__toolbar select{color:inherit;background:var(--viewer-background);border:1px solid var(--viewer-border);border-radius:5px;padding:5px}
.anyfile-publication-reader__viewport{flex:1;min-height:0;overflow:auto;position:relative;overflow-anchor:none}.anyfile-publication-reader__chapter{box-sizing:border-box;min-height:100%;border-bottom:1px solid var(--viewer-border)}
.anyfile-publication-reader__chapter iframe{display:block;width:100%;border:0}.anyfile-publication-reader__toolbar :focus-visible,.anyfile-publication-reader__sidebar :focus-visible{outline:2px solid var(--viewer-accent)}
.anyfile-publication-reader__body{flex:1;min-height:0;display:flex;overflow:hidden}
.anyfile-publication-reader__sidebar{flex:0 0 250px;max-width:44vw;min-height:0;overflow:auto;border-right:1px solid var(--viewer-border);padding:8px;font-size:13px}
.anyfile-publication-reader__sidebar[hidden]{display:none}
.anyfile-publication-reader__tabs{display:flex;gap:4px;margin-bottom:8px}
.anyfile-publication-reader__tabs button{flex:1;padding:4px 6px;border:1px solid var(--viewer-border);border-radius:4px;background:transparent;color:inherit;cursor:pointer}
.anyfile-publication-reader__tabs button[aria-selected="true"]{border-color:var(--viewer-accent);font-weight:600}
.anyfile-publication-reader__filter{width:100%;box-sizing:border-box;margin-bottom:8px;padding:4px 6px;border:1px solid var(--viewer-border);border-radius:4px;background:var(--viewer-background);color:inherit}
.anyfile-publication-reader__tree{list-style:none;margin:0;padding-left:12px}
.anyfile-publication-reader__panel>.anyfile-publication-reader__tree{padding-left:0}
.anyfile-publication-reader__tree li{margin:2px 0}
.anyfile-publication-reader__tree button{text-align:left;width:100%;padding:3px 5px;border:0;border-radius:4px;background:transparent;color:inherit;cursor:pointer;font:inherit}
.anyfile-publication-reader__tree button[aria-current="page"]{font-weight:600;color:var(--viewer-accent)}
.anyfile-publication-reader__tree summary{cursor:pointer}
.anyfile-publication-reader__tree summary>button{width:auto;display:inline}
`;
  let current = 0,
    size = 18,
    spacing = 1.7,
    width = 760,
    dark = false,
    disposed = false,
    frameRequest = 0;
  const lifetime = new AbortController();
  let pending: { index: number; fragment: string } | undefined;
  const active = new Map<
    number,
    {
      abort: AbortController;
      frame?: HTMLIFrameElement;
      ready?: boolean;
      chapter?: SafeChapter;
      resize?: ResizeObserver;
    }
  >();
  const slots = book.spine.map((item) => {
    const slot = document.createElement("section");
    slot.className = "anyfile-publication-reader__chapter";
    slot.setAttribute("aria-label", item.id);
    viewport.append(slot);
    return slot;
  });
  function userStyles(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument;
    if (!doc) return;
    const element = doc.getElementById("book-reader-style");
    if (element)
      element.textContent = `html{background:${dark ? "#171717" : "#fff"};color:${dark ? "#eee" : "#202020"}}body{box-sizing:border-box;max-width:${width}px;margin:0 auto;padding:24px;font-size:${size}px!important;line-height:${spacing}!important;overflow-wrap:anywhere}body *{max-width:100%;line-height:inherit!important;${dark ? "color:inherit!important;background-color:transparent!important" : ""}}img{height:auto}table{max-width:100%}a{color:${dark ? "#93c5fd" : "#1d4ed8"}}`;
  }
  function position() {
    const doc = active.get(current)?.frame?.contentDocument;
    if (!doc) return undefined;
    const top = viewport.scrollTop - slots[current].offsetTop;
    const nodes = Array.from(doc.body.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,td,th"));
    const node = nodes.find((element) => element.getBoundingClientRect().bottom >= top);
    return node ? { node, index: current } : undefined;
  }
  function typography() {
    const anchor = position();
    for (const state of active.values())
      if (state.frame) {
        userStyles(state.frame);
        const body = state.frame.contentDocument?.body;
        if (body)
          state.frame.style.height = `${Math.max(400, Math.ceil(body.getBoundingClientRect().height))}px`;
      }
    if (anchor)
      viewport.scrollTop = slots[anchor.index].offsetTop + anchor.node.getBoundingClientRect().top;
  }
  function jump(index: number, fragment = "") {
    current = Math.max(0, Math.min(slots.length - 1, index));
    pending = { index: current, fragment };
    viewport.scrollTop = slots[current].offsetTop;
    refresh();
    goToAnchor();
  }
  function goToAnchor() {
    if (!pending) return;
    if (!active.get(pending.index)?.ready) return;
    const frame = active.get(pending.index)?.frame,
      doc = frame?.contentDocument;
    if (!doc?.getElementById("book-reader-style")) return;
    const element = pending.fragment ? doc.getElementById(pending.fragment) : doc.body;
    viewport.scrollTop =
      slots[pending.index].offsetTop + (element?.getBoundingClientRect().top ?? 0);
    pending = undefined;
  }
  const hasSidebar = Boolean(book.tocTree?.length || book.index?.length);
  const sidebar = hasSidebar
    ? createPublicationSidebar(book, copy, (path, fragment) => {
        const targetIndex = book.spine.findIndex((item) => item.path === path);
        if (targetIndex < 0) return;
        if (targetIndex !== current || fragment) {
          history.push({ index: current, fragment: "" });
          forwardHistory.length = 0;
          updateNavButtons();
        }
        jump(targetIndex, fragment);
      })
    : undefined;
  const history: { index: number; fragment: string }[] = [];
  const forwardHistory: { index: number; fragment: string }[] = [];
  const back = button(copy.back, () => {
    const target = history.pop();
    if (target) {
      forwardHistory.push({ index: current, fragment: "" });
      jump(target.index, target.fragment);
    }
    updateNavButtons();
  });
  back.disabled = true;
  const forward = button(copy.forward, () => {
    const target = forwardHistory.pop();
    if (target) {
      history.push({ index: current, fragment: "" });
      jump(target.index, target.fragment);
    }
    updateNavButtons();
  });
  forward.disabled = true;
  function updateNavButtons() {
    back.disabled = !history.length;
    forward.disabled = !forwardHistory.length;
  }
  const previous = button(copy.previous, () => jump(current - 1));
  const next = button(copy.next, () => jump(current + 1));
  const toc = select(
    copy.contents,
    book.toc.map((item, index) => [String(index), item.label]),
    (value) => {
      const item = book.toc[Number(value)];
      const targetIndex = book.spine.findIndex((chapter) => chapter.path === item.path);
      if (targetIndex >= 0 && hasSidebar && targetIndex !== current) {
        history.push({ index: current, fragment: "" });
        forwardHistory.length = 0;
        updateNavButtons();
      }
      jump(targetIndex, item.fragment);
    },
  );
  const font = select(
    copy.size,
    [16, 18, 22, 26, 30].map((value) => [String(value), `${value}px`]),
    (value) => {
      size = Number(value);
      typography();
    },
  );
  font.value = "18";
  const line = select(
    copy.spacing,
    [1.4, 1.7, 2].map((value) => [String(value), String(value)]),
    (value) => {
      spacing = Number(value);
      typography();
    },
  );
  line.value = "1.7";
  const measure = select(
    copy.width,
    [560, 760, 960].map((value) => [String(value), `${value}px`]),
    (value) => {
      width = Number(value);
      typography();
    },
  );
  measure.value = "760";
  const body = document.createElement("div");
  body.className = "anyfile-publication-reader__body";
  if (sidebar) {
    const toggleSidebar = button(copy.sidebar, () => {
      sidebar.element.hidden = !sidebar.element.hidden;
      toggleSidebar.setAttribute("aria-expanded", String(!sidebar.element.hidden));
    });
    toggleSidebar.setAttribute("aria-expanded", "true");
    toolbar.append(title, toggleSidebar, back, forward, previous, next, toc);
    body.append(sidebar.element, viewport);
  } else {
    toolbar.append(title, back, previous, next, toc);
    body.append(viewport);
  }
  toolbar.append(
    font,
    line,
    measure,
    select(
      copy.theme,
      [
        ["light", copy.light],
        ["dark", copy.dark],
      ],
      (value) => {
        dark = value === "dark";
        typography();
      },
    ),
  );
  root.append(style, toolbar, body);
  function unload(index: number) {
    const state = active.get(index);
    if (!state) return;
    state.abort.abort();
    state.resize?.disconnect();
    slots[index].style.height = `${Math.max(400, slots[index].getBoundingClientRect().height)}px`;
    if (state.frame) {
      state.frame.onload = null;
      state.frame.remove();
    }
    state.chapter?.dispose();
    slots[index].replaceChildren();
    active.delete(index);
  }
  async function load(index: number) {
    const state: {
      abort: AbortController;
      frame?: HTMLIFrameElement;
      ready?: boolean;
      chapter?: SafeChapter;
      resize?: ResizeObserver;
    } = { abort: new AbortController() };
    active.set(index, state);
    const slot = slots[index];
    slot.textContent = copy.loading;
    try {
      const chapter = await book.loadSection(book.spine[index].path, state.abort.signal);
      if (state.abort.signal.aborted || disposed) {
        chapter.dispose();
        return;
      }
      state.chapter = chapter;
      const frame = document.createElement("iframe");
      state.frame = frame;
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.title = book.spine[index].id;
      frame.referrerPolicy = "no-referrer";
      frame.onload = () => {
        if (disposed || state.abort.signal.aborted) return;
        const doc = frame.contentDocument;
        if (!doc) return;
        userStyles(frame);
        const resize = () => {
          if (disposed || state.abort.signal.aborted) return;
          const oldHeight = slot.getBoundingClientRect().height;
          frame.style.height = `${Math.max(400, Math.ceil(doc.body.getBoundingClientRect().height))}px`;
          slot.style.height = "auto";
          if (index < current)
            viewport.scrollTop += slot.getBoundingClientRect().height - oldHeight;
          goToAnchor();
        };
        state.resize = new ResizeObserver(resize);
        state.resize.observe(doc.body);
        // Stable generated IDs survive unloading/reloading a chapter during a note jump.
        for (const link of Array.from(doc.querySelectorAll<HTMLElement>("a[data-book-link]"))) {
          if (link.id) continue;
          let id = `book-link-${link.dataset.bookLink}`;
          while (doc.getElementById(id)) id += "-";
          link.id = id;
        }
        state.ready = true;
        resize();
        doc.addEventListener("click", (event) => {
          event.preventDefault();
          const link = (event.target as Element).closest?.("a[data-book-link]");
          if (!link) return;
          const target = chapter.links[Number(link.getAttribute("data-book-link"))];
          if (target) {
            const origin = link as HTMLElement;
            history.push({ index, fragment: origin.id });
            forwardHistory.length = 0;
            updateNavButtons();
            jump(
              book.spine.findIndex((item) => item.path === target.path),
              target.fragment,
            );
          }
        });
      };
      frame.srcdoc = chapter.html;
      slot.replaceChildren(frame);
      if (chapter.missingResources) {
        const warning = document.createElement("p");
        warning.setAttribute("role", "status");
        warning.textContent = copy.missing;
        slot.prepend(warning);
      }
    } catch (error) {
      if (disposed || state.abort.signal.aborted) return;
      slot.textContent =
        error instanceof ViewerError && error.code === "resource-limit"
          ? copy.limit
          : error instanceof ViewerError && error.code === "missing-related-file"
            ? copy.missing
            : copy.invalid;
      slot.setAttribute("role", "alert");
    }
  }
  function refresh() {
    previous.disabled = current === 0;
    next.disabled = current === slots.length - 1;
    const tocIndex = book.toc.findIndex((item) => item.path === book.spine[current].path);
    if (tocIndex >= 0) toc.value = String(tocIndex);
    sidebar?.setActive(book.spine[current].path);
    for (const index of active.keys()) if (Math.abs(index - current) > 1) unload(index);
    for (const index of [current, current - 1, current + 1])
      if (index >= 0 && index < slots.length && !active.has(index)) void load(index);
  }
  viewport.onscroll = () => {
    if (frameRequest) return;
    frameRequest = requestAnimationFrame(() => {
      frameRequest = 0;
      if (disposed || pending) return;
      const center = viewport.scrollTop + Math.min(100, viewport.clientHeight / 2);
      const index = slots.findIndex((slot) => slot.offsetTop + slot.offsetHeight > center);
      if (index >= 0 && index !== current) {
        current = index;
        refresh();
      }
    });
  };
  viewport.onkeydown = (event) => {
    if (event.key === "PageDown" && event.altKey) {
      event.preventDefault();
      jump(current + 1);
    }
    if (event.key === "PageUp" && event.altKey) {
      event.preventDefault();
      jump(current - 1);
    }
  };
  async function captureImage(options: CaptureImageOptions): Promise<Blob> {
    validateCaptureOptions(options, lifetime.signal, disposed, "Publication viewer");
    const chapterIndex = parseIndexedCaptureTarget(
      options.target,
      book.spine.length,
      ["chapter", "page"],
      "Publication chapter",
    );
    const captureSignal = combineCaptureSignal(lifetime.signal, options.signal);
    const chapter = await book.loadSection(book.spine[chapterIndex]!.path, captureSignal);
    try {
      if (options.signal?.aborted) throw abortError();
      if (disposed || lifetime.signal.aborted) {
        throw new ViewerError("open-failed", "Publication viewer has been disposed.");
      }
      const parsed = new DOMParser().parseFromString(chapter.html, "text/html");
      const bg = dark ? "#171717" : "#ffffff";
      const fg = dark ? "#eeeeee" : "#202020";
      const readerCss = `html,body{background:${bg};color:${fg};margin:0;padding:24px;box-sizing:border-box;font-family:system-ui,sans-serif;font-size:${size}px;line-height:${spacing};overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}`;
      const styleText = `${readerCss}\n${collectStyleText(parsed)}`;
      const natW = Math.max(480, width + 48);
      const natH = 1056;
      return await captureDomElementToPng(parsed.body, {
        styleText,
        natW,
        natH,
        options,
        openSignal: lifetime.signal,
        disposed: () => disposed,
        label: "Publication chapter",
        background: bg,
        clone: false,
      });
    } finally {
      chapter.dispose();
    }
  }
  refresh();
  return {
    captureImage,
    dispose() {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
      cancelAnimationFrame(frameRequest);
      viewport.onscroll = null;
      viewport.onkeydown = null;
      for (const index of active.keys()) unload(index);
      root.replaceChildren();
    },
  };
}
