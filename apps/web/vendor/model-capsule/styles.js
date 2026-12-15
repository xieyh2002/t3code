import { EFFORT_BAR_CSS, ORCHESTRATOR_CSS, SECONDARY_CAPSULE_CSS } from "./effort_bar.js";

const BASE_CSS = `
:host {
  --t3c-radius: 18px;
  --t3c-row-radius: 10px;
  --t3c-font: var(--font-sans, "Inter", "Noto Sans SC", "Source Han Sans SC", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
  --t3c-shadow: 0 1px 0 color-mix(in srgb, var(--t3c-fg) 7%, transparent) inset,
    0 18px 40px -12px rgba(0, 0, 0, 0.30),
    0 4px 12px -3px rgba(0, 0, 0, 0.18);
  --t3c-anim: t3c-pop-in 0.16s cubic-bezier(0.16, 1, 0.3, 1);
  --t3c-blur: none;
  --t3c-dot: #a1a1aa;
  --t3c-effort: inherit;

  position: absolute;
  width: 0;
  height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  overflow: visible;
  pointer-events: none;
  font-family: var(--t3c-font);
  font-size: 14px;
  line-height: 18px;
  font-weight: 400;
  user-select: none;
  -webkit-user-select: none;
  color: var(--t3c-fg);
}

/* Dark surface (default), inheriting host theme variables when present */
:host,
:host([data-theme="dark"]) {
  --t3c-surface: var(--popover, #17171a);
  --t3c-bg: var(--t3c-surface);
  --t3c-bg-elevated: var(--card, #1f1f23);
  --t3c-fg: var(--popover-foreground, var(--foreground, #ebebeb));
  --t3c-fg-soft: var(--secondary-foreground, var(--foreground, #e4e4e7));
  --t3c-muted: var(--muted-foreground, #a1a1aa);
  --t3c-border: var(--border, rgba(255, 255, 255, 0.13));
  --t3c-border-strong: rgba(255, 255, 255, 0.20);
  --t3c-hover: var(--secondary, rgba(255, 255, 255, 0.09));
  --t3c-active: rgba(255, 255, 255, 0.12);
  --t3c-pill: rgba(255, 255, 255, 0.10);
  --t3c-disabled-opacity: 0.44;
  --t3c-accent: #8b5cf6;
  --t3c-warning: #e06c75;
  --t3c-opencode-inner: #4B4646;
  color-scheme: dark;
}

:host([data-theme="light"]) {
  --t3c-surface: var(--popover, #ffffff);
  --t3c-bg: var(--t3c-surface);
  --t3c-bg-elevated: var(--card, #f7f7f8);
  --t3c-fg: var(--popover-foreground, var(--foreground, #18181b));
  --t3c-fg-soft: var(--secondary-foreground, var(--foreground, #27272a));
  --t3c-muted: var(--muted-foreground, #71717a);
  --t3c-border: var(--border, rgba(20, 24, 32, 0.12));
  --t3c-border-strong: rgba(20, 24, 32, 0.20);
  --t3c-hover: var(--secondary, rgba(20, 24, 32, 0.06));
  --t3c-active: rgba(20, 24, 32, 0.09);
  --t3c-pill: rgba(20, 24, 32, 0.07);
  --t3c-disabled-opacity: 0.44;
  --t3c-accent: #7c3aed;
  --t3c-warning: #c0392b;
  --t3c-opencode-inner: #CFCECD;
  --t3c-shadow: 0 1px 0 rgba(255, 255, 255, 0.7) inset,
    0 18px 40px -14px rgba(15, 18, 26, 0.26),
    0 4px 12px -3px rgba(15, 18, 26, 0.12);
  color-scheme: light;
}

/* Glass-friendly backdrop without circular variable self-reference. */
:host([data-glass="true"]) {
  --t3c-blur: blur(var(--glass-blur, 22px)) saturate(var(--glass-saturation, 1.4));
  --t3c-glass-base: var(--chat-composer-glass-surface, var(--t3c-surface));
  --t3c-bg: color-mix(in srgb, var(--t3c-glass-base) 82%, transparent);
}

:host([hidden]) { display: none !important; }

*, *::before, *::after { box-sizing: border-box; }

@keyframes t3c-pop-in {
  from { opacity: 0; transform: translate3d(0, 6px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

/* ------------------------------------------------------------------ *
 * Popover panel
 * ------------------------------------------------------------------ */

.dk-model-options {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 7px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 254px;
  width: max-content;
  max-width: min(368px, calc(100vw - 12px));
  max-height: calc(100vh - 16px);
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
  border-radius: var(--t3c-radius);
  border: 1px solid var(--t3c-border);
  background: var(--t3c-bg);
  backdrop-filter: var(--t3c-blur);
  -webkit-backdrop-filter: var(--t3c-blur);
  box-shadow: var(--t3c-shadow);
  color: var(--t3c-fg);
  pointer-events: auto;
}

.dk-model-options, .dk-model-options * {
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.dk-model-options > :not(.t3c-model-scroll) { flex-shrink: 0; }
.t3c-model-scroll {
  min-height: 32px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.t3c-model-scroll > * { flex: none; }

.dk-model-options::-webkit-scrollbar { display: none; }

.dk-model-options:popover-open {
  animation: var(--t3c-anim);
}

.dk-model-options:not(:popover-open) { display: none; }

.dk-model-options > :is(.t3c-middle, .t3c-effort-slot) { contain: inline-size; }

/* ------------------------------------------------------------------ *
 * Top provider tab strip
 * ------------------------------------------------------------------ */

.t3c-tabs {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 3px 6px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--t3c-border);
}

.t3c-tabs-scroll {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.t3c-tabs-scroll::-webkit-scrollbar { display: none; }

.t3c-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 34px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--t3c-fg);
  font: inherit;
  opacity: 0.78;
  cursor: pointer;
  outline: none;
  transition: background 0.12s ease, opacity 0.12s ease;
}

.t3c-tab:hover:not([aria-disabled="true"]),
.t3c-tab:focus-visible {
  background: var(--t3c-hover);
  opacity: 1;
}

.t3c-tab[aria-selected="true"] {
  background: var(--t3c-pill);
  opacity: 1;
}

.t3c-tab[aria-disabled="true"] {
  opacity: 0.28;
  cursor: not-allowed;
}

.t3c-tab-icon {
  width: 16px;
  height: 16px;
  display: block;
  flex-shrink: 0;
  object-fit: contain;
}

.t3c-tab-monogram {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: var(--t3c-pill);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  color: var(--t3c-fg);
}

.t3c-tab-current {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--t3c-accent);
  pointer-events: none;
}

.t3c-tab-badge {
  position: absolute;
  right: 1px;
  bottom: 1px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--t3c-bg-elevated);
  border: 1px solid var(--t3c-border);
  font-size: 10px;
  font-weight: 700;
  line-height: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--t3c-fg);
  pointer-events: none;
}

.t3c-native {
  position: relative;
  flex: 0 0 auto;
  margin-left: auto;
  width: 30px;
  height: 30px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--t3c-muted);
  cursor: pointer;
  outline: none;
  transition: background 0.12s ease, color 0.12s ease;
}

.t3c-native::before {
  content: '';
  position: absolute;
  left: -4px;
  top: 6px;
  bottom: 6px;
  width: 1px;
  background: var(--t3c-border);
  pointer-events: none;
}

.t3c-native svg {
  width: 16px;
  height: 16px;
  display: block;
}

.t3c-native:hover,
.t3c-native:focus-visible {
  background: var(--t3c-hover);
  color: var(--t3c-fg);
}

/* ------------------------------------------------------------------ *
 * Model rows
 * ------------------------------------------------------------------ */

.dk-model-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
}

.dk-model-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 32px;
  padding: 4px 9px;
  border: 0;
  border-radius: var(--t3c-row-radius);
  background: transparent;
  color: var(--t3c-fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: background 0.1s ease, color 0.1s ease;
}

.dk-model-row:not(.dk-model-disabled):hover:not(:disabled),
.dk-model-row:not(.dk-model-disabled):focus-visible:not(:disabled) {
  background: var(--t3c-hover);
  color: var(--t3c-fg);
}

.dk-model-row[aria-pressed="true"] {
  background: var(--t3c-active);
  color: var(--t3c-fg);
}

.dk-model-row:disabled { cursor: progress; opacity: 0.6; }

.dk-model-row.dk-model-disabled {
  opacity: var(--t3c-disabled-opacity);
  cursor: not-allowed;
  background: transparent;
}

.dk-model-main {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: 1 1 auto;
}

.dk-mp-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--t3c-dot);
  opacity: 0.92;
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.dk-model-row:hover .dk-mp-dot,
.dk-model-row[aria-pressed="true"] .dk-mp-dot {
  opacity: 1;
  transform: scale(1.18);
}

.dk-model-main .dk-mp-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dk-model-main .dk-mp-effort {
  flex-shrink: 0;
  font-weight: 600;
  color: var(--t3c-effort);
  opacity: 1;
}

.dk-mp-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--t3c-pill);
  color: inherit;
  font-size: 13px;
  line-height: 20px;
  opacity: 0.72;
}

.dk-mp-end {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  width: 18px;
  flex-shrink: 0;
  color: var(--t3c-muted);
}

.dk-model-row[aria-pressed="true"] .dk-mp-end { color: var(--t3c-fg); }

.dk-mp-check,
.dk-mp-chev {
  width: 18px;
  height: 18px;
  display: block;
}

.dk-mp-chev { opacity: 0.7; }

/* ------------------------------------------------------------------ *
 * Legacy collapse, divider, status, tooltip
 * ------------------------------------------------------------------ */

.t3c-legacy-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 3px 10px;
  border: 0;
  border-radius: var(--t3c-row-radius);
  background: transparent;
  color: var(--t3c-muted);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  outline: none;
  transition: background 0.12s ease, color 0.12s ease;
}

.t3c-legacy-toggle:hover,
.t3c-legacy-toggle:focus-visible {
  background: var(--t3c-hover);
  color: var(--t3c-fg);
}

.t3c-legacy-toggle[hidden],
.t3c-divider[hidden] { display: none !important; }

.t3c-legacy-toggle .dk-mp-chev { transition: transform 0.14s ease; }
.t3c-legacy-toggle[aria-expanded="true"] .dk-mp-chev { transform: rotate(90deg); }

.t3c-legacy-list { display: flex; flex-direction: column; gap: 2px; }
.t3c-legacy-list[hidden] { display: none; }

.t3c-divider {
  height: 1px;
  margin: 3px 5px;
  background: var(--t3c-border);
}

.t3c-empty {
  padding: 10px;
  color: var(--t3c-muted);
  text-align: center;
}

.dk-model-options [role="status"] {
  padding: 5px 10px 3px;
  color: var(--t3c-warning);
  font-size: 13px;
}

.dk-model-options [role="status"]:empty { display: none; }

.dk-model-tip {
  position: fixed;
  inset: auto;
  margin: 0;
  max-width: 275px;
  padding: 8px 12px;
  border-radius: 12px;
  border: 1px solid var(--t3c-border);
  background: var(--t3c-bg-elevated);
  color: var(--t3c-fg-soft);
  box-shadow: var(--t3c-shadow);
  pointer-events: none;
  white-space: normal;
  overflow-wrap: break-word;
}

/* ------------------------------------------------------------------ *
 * Middle capsule slot (Orchestrator switch / secondary capsules)
 * ------------------------------------------------------------------ */

.t3c-middle { display: flex; flex-direction: column; gap: 5px; }
.t3c-middle:empty { display: none; }

/* ------------------------------------------------------------------ *
 * Effort slider slot
 * ------------------------------------------------------------------ */

.t3c-effort-slot { margin: 4px 0 2px; }
.t3c-effort-slot:empty { display: none; }
.t3c-effort-slot .ces-ag-effort-row[data-disabled="true"] .ces-ag-effort-head { opacity: 0.72; }

@media (prefers-reduced-motion: reduce) {
  .dk-model-options:popover-open { animation: none; }
  .dk-model-row, .t3c-tab, .t3c-native { transition: none; }
}
`;

/** Full CSS string for the capsule Shadow DOM root. */
export function buildCapsuleStyles() {
  return [BASE_CSS, EFFORT_BAR_CSS ?? "", ORCHESTRATOR_CSS ?? "", SECONDARY_CAPSULE_CSS ?? ""].join(
    "\n",
  );
}
