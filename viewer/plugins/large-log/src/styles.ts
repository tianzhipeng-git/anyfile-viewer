export const ROW_HEIGHT = 24;

export function installLargeLogStyles(root: HTMLElement): void {
  const style = document.createElement("style");
  style.textContent = `
    .anyfile-log { box-sizing:border-box; display:flex; flex-direction:column; height:100%; min-height:0; width:100%; overflow:hidden; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); font-family:var(--viewer-font-family,system-ui,-apple-system,sans-serif); font-size:12px; }
    .anyfile-log__bar { flex:none; display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; padding:6px 12px; border-bottom:1px solid var(--viewer-border,#ddd); background:var(--viewer-surface,color-mix(in srgb,var(--viewer-background,#fff) 94%,var(--viewer-foreground,#111))); }
    .anyfile-log__badge { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; border:1px solid color-mix(in srgb,var(--viewer-accent,#2563eb) 35%,var(--viewer-border,#ddd)); background:color-mix(in srgb,var(--viewer-accent,#2563eb) 10%,transparent); font-weight:600; white-space:nowrap; }
    .anyfile-log__search { display:flex; flex:1 1 220px; align-items:center; gap:4px; min-width:180px; max-width:460px; }
    .anyfile-log__input { flex:1; min-width:0; padding:4px 8px; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:12px; }
    .anyfile-log__input:focus-visible { outline:2px solid var(--viewer-accent,#2563eb); outline-offset:-1px; }
    .anyfile-log__btn { appearance:none; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:3px 8px; font:inherit; cursor:pointer; white-space:nowrap; }
    .anyfile-log__btn:hover:not(:disabled) { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 10%,var(--viewer-background,#fff)); }
    .anyfile-log__btn[aria-pressed="true"] { border-color:var(--viewer-accent,#2563eb); background:color-mix(in srgb,var(--viewer-accent,#2563eb) 16%,transparent); font-weight:600; }
    .anyfile-log__btn:disabled { opacity:0.45; cursor:default; }
    .anyfile-log__select { appearance:auto; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:3px 6px; font:inherit; }
    .anyfile-log__levels { display:flex; flex-wrap:wrap; align-items:center; gap:4px; }
    .anyfile-log__pill { appearance:none; border:1px solid var(--viewer-border,#ddd); border-radius:999px; background:var(--viewer-background,#fff); color:var(--viewer-foreground,#111); padding:2px 8px; font-size:11px; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    .anyfile-log__pill[aria-pressed="true"] { outline:2px solid currentColor; outline-offset:-1px; }
    .anyfile-log__pill--fatal { color:#b91c1c; }
    .anyfile-log__pill--error { color:#dc2626; }
    .anyfile-log__pill--warn { color:#b45309; }
    .anyfile-log__pill--info { color:#1d4ed8; }
    .anyfile-log__pill--debug { color:#6d28d9; }
    .anyfile-log__pill--trace { color:#64748b; }
    .anyfile-log__header { flex:none; display:flex; align-items:center; gap:8px; padding:4px 12px; border-bottom:1px solid var(--viewer-border,#ddd); background:color-mix(in srgb,var(--viewer-background,#fff) 96%,var(--viewer-foreground,#111)); font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:11px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:color-mix(in srgb,var(--viewer-foreground,#111) 75%,transparent); }
    .anyfile-log__banner { flex:none; padding:4px 12px; font-size:12px; border-bottom:1px solid var(--viewer-border,#ddd); background:color-mix(in srgb,var(--viewer-accent,#2563eb) 10%,var(--viewer-background,#fff)); display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .anyfile-log__banner--error { color:var(--viewer-danger,#b42318); background:color-mix(in srgb,#dc2626 10%,var(--viewer-background,#fff)); }
    .anyfile-log__main { flex:1; min-height:0; display:flex; flex-direction:column; overflow:hidden; }
    .anyfile-log__viewport { flex:1; min-height:0; min-width:0; overflow:auto; font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:12.5px; line-height:${ROW_HEIGHT}px; }
    .anyfile-log__surface { position:relative; min-width:max-content; width:100%; }
    .anyfile-log__rows { position:absolute; inset-inline:0; top:0; }
    .anyfile-log__row { box-sizing:border-box; display:flex; align-items:center; height:${ROW_HEIGHT}px; min-width:max-content; width:100%; border-left:3px solid transparent; cursor:pointer; }
    .anyfile-log__row:hover { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 7%,transparent); }
    .anyfile-log__row--selected { background:color-mix(in srgb,var(--viewer-accent,#2563eb) 14%,transparent); }
    .anyfile-log__row--fatal { border-left-color:#b91c1c; background:color-mix(in srgb,#dc2626 8%,transparent); }
    .anyfile-log__row--error { border-left-color:#dc2626; background:color-mix(in srgb,#dc2626 5%,transparent); }
    .anyfile-log__row--warn { border-left-color:#d97706; background:color-mix(in srgb,#d97706 5%,transparent); }
    .anyfile-log__row--info { border-left-color:#2563eb; }
    .anyfile-log__row--debug { border-left-color:#7c3aed; }
    .anyfile-log__row--trace { border-left-color:#94a3b8; }
    .anyfile-log__gutter { flex:none; box-sizing:border-box; width:var(--anyfile-log-gutter,10ch); padding:0 10px 0 8px; text-align:right; color:color-mix(in srgb,var(--viewer-foreground,#111) 50%,transparent); background:color-mix(in srgb,var(--viewer-background,#fff) 95%,var(--viewer-foreground,#111)); border-right:1px solid var(--viewer-border,#ddd); user-select:none; white-space:pre; }
    .anyfile-log__lvl { flex:none; width:5.5ch; text-align:center; font-size:10.5px; font-weight:700; text-transform:uppercase; padding:0 4px; user-select:none; }
    .anyfile-log__lvl--fatal { color:#b91c1c; }
    .anyfile-log__lvl--error { color:#dc2626; }
    .anyfile-log__lvl--warn { color:#b45309; }
    .anyfile-log__lvl--info { color:#1d4ed8; }
    .anyfile-log__lvl--debug { color:#6d28d9; }
    .anyfile-log__lvl--trace { color:#64748b; }
    .anyfile-log__text { flex:1; padding:0 16px 0 8px; white-space:pre; tab-size:4; }
    .anyfile-log__text mark { background:color-mix(in srgb,#facc15 55%,transparent); color:inherit; border-radius:2px; padding:0 1px; }
    .anyfile-log__inspector { flex:none; max-height:38%; min-height:110px; overflow:auto; border-top:2px solid var(--viewer-border,#ddd); background:var(--viewer-surface,color-mix(in srgb,var(--viewer-background,#fff) 96%,var(--viewer-foreground,#111))); padding:8px 12px; display:none; }
    .anyfile-log__inspector--open { display:block; }
    .anyfile-log__inspector-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px; font-weight:600; }
    .anyfile-log__inspector-actions { display:flex; align-items:center; gap:6px; }
    .anyfile-log__inspector-table { width:100%; border-collapse:collapse; font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:12px; margin-bottom:6px; }
    .anyfile-log__inspector-table th, .anyfile-log__inspector-table td { text-align:left; vertical-align:top; padding:3px 8px; border:1px solid var(--viewer-border,#ddd); word-break:break-word; }
    .anyfile-log__inspector-table th { width:26%; background:color-mix(in srgb,var(--viewer-background,#fff) 90%,var(--viewer-foreground,#111)); }
    .anyfile-log__inspector-pre { margin:0; padding:8px; border:1px solid var(--viewer-border,#ddd); border-radius:6px; background:var(--viewer-background,#fff); font-family:var(--viewer-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:12px; white-space:pre-wrap; word-break:break-all; }
    .anyfile-log__status { flex:none; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 12px; padding:4px 12px; border-top:1px solid var(--viewer-border,#ddd); background:var(--viewer-surface,color-mix(in srgb,var(--viewer-background,#fff) 94%,var(--viewer-foreground,#111))); color:color-mix(in srgb,var(--viewer-foreground,#111) 72%,transparent); font-variant-numeric:tabular-nums; }
    .anyfile-log__empty { padding:24px; text-align:center; color:color-mix(in srgb,var(--viewer-foreground,#111) 60%,transparent); }
  `;
  root.append(style);
}
