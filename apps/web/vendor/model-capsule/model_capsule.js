import { buildCapsuleViewModel } from "./adapter.js";
import { buildCapsuleStyles } from "./styles.js";
import {
  createEffortSettingsController,
  effortEffects,
  mountEffortBar,
  mountOrchestratorSwitch,
  mountSecondaryCapsules,
} from "./effort_bar.js";
import { motionThemes } from "./motion_themes.js";
import { createProviderIconElement, NATIVE_PICKER_ICON_SVG } from "./provider_icons.js";

const EFFORT_CAPTION = "思考强度";

const SVG_CHECK =
  '<svg class="dk-mp-check" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z"/></svg>';
const SVG_CHEV =
  '<svg class="dk-mp-chev" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M504-480 320-664l56-56 240 240-240 240-56-56 184-184Z"/></svg>';

function safe(fn, fallback) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

function dotColorFor(name, accentColor) {
  return safe(() => motionThemes().dotColorFor(name, accentColor ?? undefined), "") || "";
}

function tintFor(levelId, index, count, modelName, hasOffFirst = false) {
  return safe(() => {
    const effects = effortEffects();
    if (typeof effects?.valueColorFor !== "function") return "";
    return (
      effects.valueColorFor(
        levelId,
        index,
        count,
        index === count - 1,
        hasOffFirst,
        false,
        modelName,
      ) || ""
    );
  }, "");
}

function setElementVisible(element, visible) {
  if (!element) return;
  element.hidden = !visible;
  element.style.display = visible ? "" : "none";
}

function findDescriptorById(host, id) {
  const traits = host?.activeTraits;
  if (traits) {
    const buckets = [
      traits.effort?.descriptor,
      traits.speedSelect,
      traits.fastToggle,
      traits.ultracodeToggle,
      ...(Array.isArray(traits.others) ? traits.others.map((entry) => entry?.descriptor) : []),
    ];
    for (const descriptor of buckets) {
      if (descriptor && descriptor.id === id) return descriptor;
    }
  }
  const entry = (host?.instanceEntries ?? []).find(
    (item) => item?.instanceId === host?.selectedInstanceId,
  );
  const model = (entry?.models ?? []).find((item) => item?.slug === host?.selectedModel);
  const descriptors = model?.capabilities?.optionDescriptors;
  return Array.isArray(descriptors)
    ? (descriptors.find((descriptor) => descriptor?.id === id) ?? null)
    : null;
}

export function computePanelAnchor(rect, viewport, formRect = null) {
  if (!rect || (!rect.width && !rect.height)) return null;
  const viewportWidth = viewport?.width ?? 0;
  const viewportHeight = viewport?.height ?? 0;
  const refCenterX =
    formRect && formRect.width > 0 ? formRect.left + formRect.width / 2 : viewportWidth / 2;
  const triggerCenterX = rect.left + rect.width / 2;
  const align = triggerCenterX >= refCenterX ? "end" : "start";
  const edgeOffset = align === "end" ? viewportWidth - rect.right : rect.left;
  // 避开桌面窗口标题栏的拖拽区域，另留 6px 按钮间距。
  const roomAbove = rect.top - 48 - 6;
  const roomBelow = viewportHeight - rect.bottom - 12;
  const placement = roomAbove < 200 && roomBelow > roomAbove ? "below" : "above";
  return {
    align,
    edgeOffset,
    placement,
    top: rect.bottom + 6,
    bottom: viewportHeight - rect.top + 6,
    maxHeight: Math.max(72, placement === "below" ? roomBelow : roomAbove),
  };
}

export function resolvePanelPlacement(anchor, panelWidth, viewportWidth) {
  if (!anchor) return null;
  const width = panelWidth > 0 ? panelWidth : Math.min(300, Math.max(0, viewportWidth - 12));
  const maxOffset = Math.max(6, viewportWidth - width - 6);
  const offset = Math.round(Math.max(6, Math.min(anchor.edgeOffset, maxOffset)));
  return {
    left: anchor.align === "end" ? "auto" : `${offset}px`,
    right: anchor.align === "end" ? `${offset}px` : "auto",
    top: anchor.placement === "below" ? `${Math.round(anchor.top)}px` : "auto",
    bottom: anchor.placement === "below" ? "auto" : `${Math.round(anchor.bottom)}px`,
    maxHeight: `${Math.round(anchor.maxHeight)}px`,
  };
}

/**
 * Mount a model capsule for one composer container.
 *
 * @param {HTMLElement} containerEl  direct parent of `[data-chat-provider-model-picker]`
 * @param {object} host  BridgeHost (see CONTRACT.md §2)
 * @returns {{ sync(nextHost?: object): void, dispose(): void }}
 */
export function createModelCapsule(containerEl, host) {
  if (!containerEl) throw new Error("createModelCapsule: containerEl is required");

  let currentHost = host ?? null;
  let viewedInstanceId = null;
  let useNative = false;
  let nativeRequested = false;
  let nativeHijacked = false;
  let legacyExpanded = false;
  let legacyTouched = false;
  let skipNextNativeClick = false;
  let lastVm = null;
  let lockedAnchor = null;
  let openingPopover = false;
  let disposed = false;

  let orchestrator = null;
  let secondary = null;
  let effortBar = null;
  let fallbackSettings = null;

  const hostEl = document.createElement("div");
  hostEl.setAttribute("data-t3-model-capsule-host", "true");
  const shadow = hostEl.attachShadow({ mode: "open" });

  const styleEl = document.createElement("style");
  styleEl.textContent = safe(() => buildCapsuleStyles(), "");

  const panel = document.createElement("div");
  panel.className = "dk-model-options";
  panel.popover = "auto";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "模型与推理强度");

  const tabsBar = document.createElement("div");
  tabsBar.className = "t3c-tabs";
  const tabsScroll = document.createElement("div");
  tabsScroll.className = "t3c-tabs-scroll";
  tabsScroll.setAttribute("role", "tablist");
  const nativeButton = document.createElement("button");
  nativeButton.type = "button";
  nativeButton.className = "t3c-native";
  nativeButton.innerHTML = NATIVE_PICKER_ICON_SVG;
  nativeButton.setAttribute("aria-label", "切换到 T3 Code 原生模型选择器");
  nativeButton.title = "切换到 T3 Code 原生模型选择器";
  tabsBar.append(tabsScroll, nativeButton);

  const list = document.createElement("div");
  list.className = "dk-model-list";
  list.setAttribute("role", "menu");

  const legacyToggle = document.createElement("button");
  legacyToggle.type = "button";
  legacyToggle.className = "t3c-legacy-toggle";
  legacyToggle.hidden = true;

  const legacyList = document.createElement("div");
  legacyList.className = "t3c-legacy-list";
  legacyList.hidden = true;

  const divider = document.createElement("div");
  divider.className = "t3c-divider";

  const middleSlot = document.createElement("div");
  middleSlot.className = "t3c-middle";

  const effortSlot = document.createElement("div");
  effortSlot.className = "t3c-effort-slot";

  const status = document.createElement("div");
  status.setAttribute("role", "status");

  const modelScroll = document.createElement("div");
  modelScroll.className = "t3c-model-scroll";
  modelScroll.append(list, legacyToggle, legacyList);
  panel.append(tabsBar, modelScroll, divider, middleSlot, effortSlot, status);
  shadow.append(styleEl, panel);

  const findNative = () => containerEl.querySelector("[data-chat-provider-model-picker]");

  function detectMultipleModelsSelected() {
    if (!currentHost?.multipleModelsEnabled) return false;
    const nativeEl = findNative();
    const iconGroup = nativeEl?.querySelector?.("[data-chat-provider-model-picker-icon]");
    if (!iconGroup) return false;
    const cls = typeof iconGroup.className === "string" ? iconGroup.className : "";
    return cls.includes("-space-x-1");
  }

  function mountHostElement() {
    const nativeEl = findNative();
    const anchor = nativeEl ?? currentHost?.anchorEl;
    const parent = anchor?.parentNode ?? containerEl;
    if (!parent) return;
    if (hostEl.isConnected && hostEl.parentNode === parent) return;
    parent.append(hostEl);
  }

  function applyTheme() {
    const root = document.documentElement;
    const className = typeof root.className === "string" ? root.className : "";
    const datasetTheme = root.dataset?.theme ?? "";
    const dark = className.split(/\s+/).includes("dark") || datasetTheme === "dark";
    hostEl.setAttribute("data-theme", dark ? "dark" : "light");
    const glass = /glass|translucent|blur/i.test(`${className} ${datasetTheme}`);
    hostEl.setAttribute("data-glass", glass ? "true" : "false");
  }

  const themeObserver = new MutationObserver(() => {
    applyTheme();
    if (isOpen()) applyLockedPosition();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme", "style"],
  });

  function captureAnchor() {
    const anchor = findNative();
    const rect = anchor?.getBoundingClientRect?.();
    const formRect =
      containerEl.closest?.("[data-chat-composer-form]")?.getBoundingClientRect?.() ?? null;
    return computePanelAnchor(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      formRect,
    );
  }

  function applyLockedPosition() {
    if (!lockedAnchor) return;
    const style = resolvePanelPlacement(lockedAnchor, panel.offsetWidth, window.innerWidth);
    if (!style) return;
    panel.style.left = style.left;
    panel.style.right = style.right;
    panel.style.top = style.top;
    panel.style.bottom = style.bottom;
    panel.style.maxHeight = style.maxHeight;
  }

  function positionPanel(refreshAnchor = false) {
    if (refreshAnchor || !lockedAnchor) {
      const nextAnchor = captureAnchor();
      if (!nextAnchor) return;
      lockedAnchor = nextAnchor;
    }
    applyLockedPosition();
  }

  function setStatus(text) {
    status.textContent = text || "";
  }

  function isOpen() {
    return panel.matches(":popover-open");
  }

  function openPopover() {
    if (disposed) return;
    skipNextNativeClick = false;
    lockedAnchor = captureAnchor();
    openingPopover = true;
    try {
      render();
      if (lastVm?.fallbackToNative || currentHost?.disabled) return;
      applyLockedPosition();
      if (!isOpen()) safe(() => panel.showPopover());
    } finally {
      openingPopover = false;
    }
    if (isOpen()) {
      applyLockedPosition();
      orchestrator?.setOpen?.(true);
      secondary?.setOpen?.(true);
      effortBar?.setOpen?.(true);
    } else {
      lockedAnchor = null;
    }
  }

  function closePopover() {
    lockedAnchor = null;
    fallbackSettings?.close?.();
    if (isOpen()) safe(() => panel.hidePopover());
    orchestrator?.setOpen?.(false);
    secondary?.setOpen?.(false);
    effortBar?.setOpen?.(false);
  }

  let renderedTabsKey = null;
  function renderTabs(vm) {
    // 宿主在按下和松开之间同步时，保留原按钮以便接收 click。
    const key = JSON.stringify(vm.tabs);
    if (key === renderedTabsKey) return;
    renderedTabsKey = key;
    const activeEl = shadow.activeElement;
    const focusedTabId = activeEl?.closest?.(".t3c-tab")?.dataset?.instanceId ?? null;
    tabsScroll.replaceChildren();
    for (const tab of vm.tabs) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "t3c-tab";
      el.setAttribute("role", "tab");
      el.dataset.instanceId = tab.instanceId;
      el.setAttribute("aria-selected", String(tab.active));
      el.setAttribute("aria-label", tab.label);
      el.title =
        tab.disabled && tab.disabledReason ? `${tab.label} · ${tab.disabledReason}` : tab.label;
      if (tab.disabled) {
        el.setAttribute("aria-disabled", "true");
      }
      el.append(createProviderIconElement(tab, document));
      if (tab.duplicateDriver) {
        const initial = ([...(tab.label || "").trim()][0] || "").toUpperCase();
        if (initial) {
          const badge = document.createElement("span");
          badge.className = "t3c-tab-badge";
          badge.setAttribute("aria-hidden", "true");
          badge.textContent = initial;
          if (tab.accentColor) {
            badge.style.background = tab.accentColor;
            badge.style.borderColor = "var(--t3c-bg)";
            const hex = tab.accentColor.replace("#", "");
            if (/^[0-9a-f]{6}$/i.test(hex)) {
              const r = parseInt(hex.slice(0, 2), 16);
              const g = parseInt(hex.slice(2, 4), 16);
              const b = parseInt(hex.slice(4, 6), 16);
              const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
              badge.style.color = lum > 0.62 ? "#111113" : "#ffffff";
            }
          }
          el.append(badge);
        }
      }
      if (tab.current && !tab.active) {
        const current = document.createElement("span");
        current.className = "t3c-tab-current";
        current.setAttribute("aria-hidden", "true");
        el.append(current);
      }
      tabsScroll.append(el);
    }
    if (focusedTabId) {
      for (const node of tabsScroll.querySelectorAll(".t3c-tab")) {
        if (node.dataset?.instanceId === focusedTabId) {
          node.focus?.({ preventScroll: true });
          break;
        }
      }
    }
    tabsScroll
      .querySelector('.t3c-tab[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function createRow(row) {
    const el = document.createElement(row.disabled ? "div" : "button");
    if (!row.disabled) el.type = "button";
    el.className = `dk-model-row${row.disabled ? " dk-model-disabled" : ""}`;
    el.dataset.slug = row.slug;
    el.dataset.baseSlug = row.baseSlug;
    el.dataset.instanceId = row.instanceId;
    el.setAttribute("role", "menuitem");
    el.setAttribute("aria-pressed", String(row.isActive));
    if (row.disabled) {
      el.setAttribute("aria-disabled", "true");
      el.title = row.disabledReason ?? "";
    }

    const main = document.createElement("span");
    main.className = "dk-model-main";
    const dot = document.createElement("span");
    dot.className = "dk-mp-dot";
    if (row.dotColor) dot.style.background = row.dotColor;
    const name = document.createElement("span");
    name.className = "dk-mp-name";
    name.textContent = row.name;
    main.append(dot, name);

    if (row.effortLabel) {
      const effort = document.createElement("span");
      effort.className = "dk-mp-effort";
      effort.textContent = row.effortLabel;
      const hasOff = row.effortCount === 2 && (row.effortId === "on" || row.effortId === "off");
      const color = tintFor(row.effortId, row.effortIndex, row.effortCount, row.name, hasOff);
      if (color) effort.style.color = color;
      main.append(effort);
    }
    if (row.badge) {
      const badge = document.createElement("span");
      badge.className = "dk-mp-badge";
      badge.textContent = row.badge;
      main.append(badge);
    }

    const end = document.createElement("span");
    end.className = "dk-mp-end";
    if (row.isActive) end.innerHTML = SVG_CHECK;
    el.append(main, end);
    return el;
  }

  function renderRows(vm) {
    const activeEl = shadow.activeElement;
    const focusedRowEl = activeEl?.closest?.(".dk-model-row");
    const focusedBaseSlug =
      focusedRowEl && (focusedRowEl.parentNode === list || focusedRowEl.parentNode === legacyList)
        ? (focusedRowEl.dataset?.baseSlug ?? null)
        : null;

    const regular = [];
    const legacy = [];
    for (const row of vm.rows) (row.isLegacy ? legacy : regular).push(row);

    list.replaceChildren(...regular.map(createRow));
    legacyList.replaceChildren(...legacy.map(createRow));

    const hasLegacy = legacy.length > 0;
    legacyToggle.hidden = !hasLegacy;
    if (!hasLegacy) {
      legacyList.hidden = true;
      legacyToggle.setAttribute("aria-expanded", "false");
    } else {
      const expanded = legacyTouched ? legacyExpanded : vm.activeIsLegacy;
      legacyExpanded = expanded;
      legacyList.hidden = !expanded;
      legacyToggle.setAttribute("aria-expanded", String(expanded));
      legacyToggle.replaceChildren();
      const text = document.createElement("span");
      text.textContent = expanded ? "收起旧版模型" : `更多旧版模型（${legacy.length}）`;
      const chev = document.createElement("span");
      chev.className = "dk-mp-end";
      chev.innerHTML = SVG_CHEV;
      legacyToggle.append(text, chev);
    }

    if (focusedBaseSlug) {
      for (const node of [
        ...list.querySelectorAll(".dk-model-row"),
        ...legacyList.querySelectorAll(".dk-model-row"),
      ]) {
        if (node.dataset?.baseSlug === focusedBaseSlug && !node.hidden) {
          node.focus?.({ preventScroll: true });
          break;
        }
      }
    }
  }

  function openContextSettings(x, y, target, tab) {
    const showOrchestratorTab = lastVm?.middleSlot?.kind === "orchestrator";
    if (effortBar) {
      effortBar.openSettings?.(x, y, target, tab, { showOrchestratorTab });
      return true;
    }
    if (showOrchestratorTab) {
      fallbackSettings ??= createEffortSettingsController(middleSlot, {
        anchorElement: middleSlot,
      });
      fallbackSettings.open(x, y, target, "orch", {
        showOrchestratorTab: true,
        anchorEl: target || middleSlot,
      });
      return true;
    }
    return false;
  }

  function ensureOrchestrator() {
    if (orchestrator) return orchestrator;
    orchestrator = mountOrchestratorSwitch(
      () => {
        if (currentHost?.disabled) return;
        const slot = lastVm?.middleSlot;
        if (!slot || slot.kind !== "orchestrator" || slot.disabled || !slot.targetSlug) return;
        setStatus("");
        safe(() => currentHost?.selectModel?.(lastVm.viewedInstanceId, slot.targetSlug));
      },
      (x, y, target, tab) => openContextSettings(x, y, target, tab),
    );
    middleSlot.append(orchestrator.element);
    return orchestrator;
  }

  function ensureSecondary() {
    if (secondary) return secondary;
    secondary = mountSecondaryCapsules(
      (itemOrId, maybeValue) => {
        if (currentHost?.disabled) return;
        const slot = lastVm?.middleSlot;
        const items = slot?.kind === "secondary" ? slot.items : [];
        const item =
          itemOrId && typeof itemOrId === "object"
            ? itemOrId
            : items.find((entry) => entry.id === itemOrId);
        if (!item) return;
        if (item.disabled) {
          setStatus(item.tooltip ?? "当前不可用");
          return;
        }
        applySecondaryItem(item, maybeValue);
      },
      (x, y, target, tab) => openContextSettings(x, y, target, tab),
    );
    middleSlot.append(secondary.element);
    return secondary;
  }

  function applySecondaryItem(item, maybeValue) {
    const traits = currentHost?.activeTraits;
    if (!traits) {
      setStatus("当前模型不支持此选项");
      return;
    }
    const nextValue = maybeValue !== undefined ? maybeValue : item.nextValue;
    setStatus("");
    if (item.kind === "boolean") {
      if (typeof traits.changeBoolean === "function") {
        safe(() => traits.changeBoolean(item.id, Boolean(nextValue)));
        return;
      }
    }
    const descriptor = findDescriptorById(currentHost, item.id);
    if (descriptor && typeof traits.changeSelect === "function") {
      safe(() => traits.changeSelect(descriptor, String(nextValue)));
      return;
    }
    setStatus("当前模型不支持此选项");
  }

  function renderMiddle(vm) {
    const slot = vm.middleSlot;
    if (slot.kind !== "orchestrator") fallbackSettings?.close?.();
    if (slot.kind === "orchestrator") {
      const control = ensureOrchestrator();
      if (secondary) {
        secondary.setState?.({ visible: false, items: [], modelName: "" });
        setElementVisible(secondary.element, false);
      }
      setElementVisible(control.element, true);
      control.setState?.({
        visible: true,
        disabled: slot.disabled,
        ariaDisabled: slot.disabled,
        checked: slot.checked,
        modelName: slot.modelName,
        tooltip: slot.tooltip ?? "",
      });
      return;
    }
    if (slot.kind === "secondary" && slot.items.length) {
      const control = ensureSecondary();
      if (orchestrator) {
        orchestrator.setState?.({
          visible: false,
          disabled: true,
          ariaDisabled: true,
          checked: false,
          modelName: "",
          tooltip: "",
        });
        setElementVisible(orchestrator.element, false);
      }
      setElementVisible(control.element, true);
      control.setState?.({ visible: true, items: slot.items, modelName: slot.modelName });
      return;
    }
    if (orchestrator) {
      orchestrator.setState?.({
        visible: false,
        disabled: true,
        ariaDisabled: true,
        checked: false,
        modelName: "",
        tooltip: "",
      });
      setElementVisible(orchestrator.element, false);
    }
    if (secondary) {
      secondary.setState?.({ visible: false, items: [], modelName: "" });
      setElementVisible(secondary.element, false);
    }
  }

  function renderEffort(vm) {
    if (!vm.effortBar) {
      if (effortBar) {
        effortBar.setOpen?.(false);
        effortBar.element.remove();
        safe(() => effortBar.dispose?.());
        effortBar = null;
      }
      return;
    }
    if (!effortBar) {
      fallbackSettings?.close?.();
      fallbackSettings = null;
      effortBar = mountEffortBar(
        (levelId) => {
          if (currentHost?.disabled || lastVm?.effortBar?.disabled || lastVm?.effortBar?.locked)
            return;
          const traits = currentHost?.activeTraits;
          const descriptor = traits?.effort?.descriptor;
          if (!descriptor) return;
          if (descriptor.type === "boolean")
            safe(() => traits.changeBoolean?.(descriptor.id, levelId === "on"));
          else safe(() => traits.changeSelect?.(descriptor, levelId));
        },
        (info) => orchestrator?.setContext?.(info?.baseName, info?.energy),
      );
      effortSlot.append(effortBar.element);
    }
    effortBar.refresh?.(
      { ...vm.effortBar, showOrchestratorTab: vm.middleSlot.kind === "orchestrator" },
      null,
      EFFORT_CAPTION,
      null,
    );
    effortBar.setOpen?.(isOpen());
  }

  function teardownControllers() {
    fallbackSettings?.close?.();
    fallbackSettings = null;
    if (orchestrator) {
      safe(() => orchestrator.dispose?.());
      orchestrator.element.remove();
      orchestrator = null;
    }
    if (secondary) {
      safe(() => secondary.dispose?.());
      secondary.element.remove();
      secondary = null;
    }
    if (effortBar) {
      safe(() => effortBar.dispose?.());
      effortBar.element.remove();
      effortBar = null;
    }
  }

  function render() {
    if (disposed) return;
    applyTheme();
    const vm = buildCapsuleViewModel(currentHost, viewedInstanceId, {
      useNativePicker: useNative,
      dotColorFor,
      hasMultipleModelSelections: detectMultipleModelsSelected(),
    });
    lastVm = vm;

    if (vm.fallbackToNative) {
      hostEl.hidden = true;
      teardownControllers();
      if (isOpen()) closePopover();
      return;
    }

    hostEl.hidden = false;
    renderTabs(vm);
    renderRows(vm);
    renderMiddle(vm);
    renderEffort(vm);
    divider.hidden = vm.middleSlot.kind === "none" && !vm.effortBar;
    if (currentHost?.disabled && isOpen()) closePopover();
    else if (isOpen()) applyLockedPosition();
  }

  function switchToNative(open = true) {
    useNative = true;
    render();
    if (open) {
      nativeRequested = true;
      safe(() => currentHost?.openNativePicker?.());
    }
  }

  function switchToCapsule() {
    useNative = false;
    nativeRequested = false;
    if (currentHost?.modelPickerOpen) safe(() => currentHost.closeNativePicker?.());
    render();
  }

  function handleNativePickerOpen() {
    const open = Boolean(currentHost?.modelPickerOpen);
    if (!open) {
      nativeHijacked = false;
      nativeRequested = false;
      return;
    }
    if (nativeHijacked || useNative || nativeRequested) return;
    if (lastVm?.fallbackToNative) return;
    nativeHijacked = true;
    safe(() => currentHost?.closeNativePicker?.());
    openPopover();
  }

  const onPanelClick = (event) => {
    const path = event.composedPath?.() ?? [];
    const target = path[0] instanceof Element ? path[0] : null;
    if (!target) return;

    const tab = target.closest(".t3c-tab");
    if (tab) {
      if (tab.getAttribute("aria-disabled") === "true") {
        setStatus(tab.title || "当前会话已锁定此提供商");
        return;
      }
      setStatus("");
      viewedInstanceId = tab.dataset.instanceId ?? null;
      modelScroll.scrollTop = 0;
      legacyTouched = false;
      render();
      return;
    }

    const rowEl = target.closest(".dk-model-row");
    if (rowEl) {
      if (currentHost?.disabled) {
        setStatus("当前不可用");
        return;
      }
      const row = lastVm?.rows.find(
        (item) => item.slug === rowEl.dataset.slug && item.baseSlug === rowEl.dataset.baseSlug,
      );
      if (!row) return;
      if (row.disabled) {
        setStatus(row.disabledReason ?? "此模型不可用");
        return;
      }
      setStatus("");
      safe(() => currentHost?.selectModel?.(row.instanceId, row.slug));
      return;
    }

    if (target.closest(".t3c-native")) {
      closePopover();
      switchToNative(true);
    }
  };

  const onLegacyToggle = () => {
    legacyTouched = true;
    legacyExpanded = !legacyExpanded;
    render();
  };

  const isOnNativeTrigger = (event) => {
    const path = typeof event?.composedPath === "function" ? event.composedPath() : [];
    const nodes = path.length ? path : event?.target ? [event.target] : [];
    return nodes.some(
      (node) =>
        typeof node?.getAttribute === "function" &&
        node.getAttribute("data-chat-provider-model-picker") != null,
    );
  };

  const resetSkipNextNativeClick = () => {
    skipNextNativeClick = false;
  };

  const onNativePointerDown = (event) => {
    if (event.button !== 0 || !isOnNativeTrigger(event)) return;
    if (useNative || lastVm?.fallbackToNative || currentHost?.disabled) return;
    const nativeEl = findNative();
    if (nativeEl?.disabled) return;
    if (isOpen()) {
      skipNextNativeClick = true;
      closePopover();
      event.stopPropagation();
      return;
    }
    skipNextNativeClick = false;
    event.stopPropagation();
  };

  const onNativeClick = (event) => {
    if (!isOnNativeTrigger(event)) return;
    if (useNative || lastVm?.fallbackToNative || currentHost?.disabled) return;
    const nativeEl = findNative();
    if (nativeEl?.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (skipNextNativeClick) {
      skipNextNativeClick = false;
      return;
    }
    if (isOpen()) closePopover();
    else openPopover();
  };

  const onContextMenu = (event) => {
    if (!isOnNativeTrigger(event)) return;
    if (useNative) {
      event.preventDefault();
      switchToCapsule();
      return;
    }
    if (lastVm?.fallbackToNative) return;
    event.preventDefault();
    closePopover();
    switchToNative(true);
  };

  const onKeyDown = (event) => {
    if (!isOpen()) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [
      ...panel.querySelectorAll(
        ".dk-model-row:not(.dk-model-disabled), .t3c-tab, .t3c-native, .t3c-legacy-toggle",
      ),
    ].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const active = shadow.activeElement;
    const index = items.indexOf(active);
    const next =
      event.key === "ArrowDown"
        ? items[(index + 1) % items.length]
        : items[(index - 1 + items.length) % items.length];
    if (!next) return;
    event.preventDefault();
    next.focus?.({ preventScroll: true });
    next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const onBeforeToggle = (event) => {
    if (event.newState !== "open" || openingPopover) return;
    if (!lockedAnchor) lockedAnchor = captureAnchor();
    render();
    applyLockedPosition();
    orchestrator?.setOpen?.(true);
    secondary?.setOpen?.(true);
    effortBar?.setOpen?.(true);
  };

  const onToggle = (event) => {
    if (event.newState === "open") {
      applyLockedPosition();
      return;
    }
    lockedAnchor = null;
    fallbackSettings?.close?.();
    orchestrator?.setOpen?.(false);
    secondary?.setOpen?.(false);
    effortBar?.setOpen?.(false);
  };

  const onPrefs = (event) => {
    const next = event?.detail?.useNativePicker;
    if (typeof next !== "boolean") return;
    useNative = next;
    nativeRequested = false;
    render();
  };

  const onWindowResize = () => {
    if (isOpen()) positionPanel(true);
  };

  panel.addEventListener("click", onPanelClick);
  panel.addEventListener("beforetoggle", onBeforeToggle);
  panel.addEventListener("toggle", onToggle);
  panel.addEventListener("keydown", onKeyDown);
  legacyToggle.addEventListener("click", onLegacyToggle);
  containerEl.addEventListener("pointerdown", onNativePointerDown, true);
  containerEl.addEventListener("click", onNativeClick, true);
  containerEl.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("t3-model-capsule:prefs", onPrefs);
  window.addEventListener("resize", onWindowResize, { passive: true });
  window.addEventListener("blur", resetSkipNextNativeClick);
  window.addEventListener("pointercancel", resetSkipNextNativeClick);

  mountHostElement();
  applyTheme();
  render();

  return {
    sync(nextHost) {
      if (disposed) return;
      if (nextHost) currentHost = nextHost;
      mountHostElement();
      render();
      handleNativePickerOpen();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      panel.removeEventListener("click", onPanelClick);
      panel.removeEventListener("beforetoggle", onBeforeToggle);
      panel.removeEventListener("toggle", onToggle);
      panel.removeEventListener("keydown", onKeyDown);
      legacyToggle.removeEventListener("click", onLegacyToggle);
      containerEl.removeEventListener("pointerdown", onNativePointerDown, true);
      containerEl.removeEventListener("click", onNativeClick, true);
      containerEl.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("t3-model-capsule:prefs", onPrefs);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("blur", resetSkipNextNativeClick);
      window.removeEventListener("pointercancel", resetSkipNextNativeClick);
      themeObserver.disconnect();
      closePopover();
      teardownControllers();

      hostEl.remove();
    },
  };
}
