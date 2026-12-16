// oxlint-disable shadcn/no-unknown-classes -- These component classes are defined in capsule.css.
import type { createModelCapsule } from "../../../../vendor/model-capsule/model_capsule.d.ts";
import { RegistryContext } from "@effect/atom-react";
import { ProviderInstanceId } from "@t3tools/contracts";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { useGT, useMessages } from "gt-react";
import { BoltIcon, CheckIcon, ChevronDownIcon, OrbitIcon } from "lucide-react";
import {
  cloneElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactElement,
} from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { isProviderInstancePickerReady } from "~/providerInstances";
import { useStableCallback } from "~/hooks/useStableCallback";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { ComposerControl } from "../ComposerControl";
import type { ComposerControlsBar } from "../ComposerControlsBar";
import type { ComposerModelPicker } from "../ComposerFooterControls";
import { ComposerLeadingControls } from "../ComposerLeadingControls";
import { ComposerPickerFooter } from "../ComposerModelEffort";
import { takeOpenTarget, useComposerMenuProps } from "../composerEventScope";
import { ContextUsageRing } from "../contextUsage/ContextUsageRing";
import { useTraitsSelection, type TraitsSelectionInput } from "../TraitsPicker";
import {
  buildCapsuleViewModel,
  computePanelAnchor,
  resolvePanelPlacement,
  isEffortDescriptor,
  type ActiveTraits,
  type BridgeHost,
} from "./adapter";
import { EffortSettings, EffortSlider, effortLabel } from "./EffortSlider";
import { readSettings, writeSettings } from "./effortEngine";
import { OrchestratorSwitch } from "./OrchestratorSwitch";
import { NativePickerIcon, ProviderIcon } from "./ProviderIcons";
import { SecondaryCapsules } from "./SecondaryCapsules";

import "./capsule.css";

type Props = ComponentProps<typeof ComposerControlsBar> & {
  traitsInput: TraitsSelectionInput | null;
  nativePicker: ReactElement<ComponentProps<typeof ComposerModelPicker>>;
};

export function UnavailableProviderControl({
  leading,
  ...button
}: ComponentProps<typeof ComposerControl> & { leading: ReactElement }) {
  return (
    <>
      {leading}
      <ComposerControl {...button} />
    </>
  );
}

export function ModelCapsule(props: Props) {
  const { routeKind, traitsInput, nativePicker } = props;
  const entry = props.providerInstanceEntries.find(
    (item) => item.instanceId === props.selectedInstanceId,
  );
  if (
    routeKind === "draft" ||
    !traitsInput ||
    !entry ||
    !isProviderInstancePickerReady(entry) ||
    (props.lockedProvider !== null && props.lockedProvider !== entry.driverKind) ||
    (props.lockedContinuationGroupKey !== null &&
      props.lockedContinuationGroupKey !== entry.continuationGroupKey) ||
    props.showProviderUnavailable ||
    props.providerCatalogPending ||
    props.getModelDisabledReason(
      props.selectedInstanceId,
      props.selectedModelForPickerWithCustomFallback,
    ) !== null
  ) {
    return (
      <>
        <ComposerLeadingControls {...props} />
        {nativePicker}
      </>
    );
  }
  return <ThreadModelCapsule {...props} traitsInput={traitsInput} />;
}

function ThreadModelCapsule(props: Props & { traitsInput: TraitsSelectionInput }) {
  const gt = useGT();
  const m = useMessages();
  const menuProps = useComposerMenuProps();
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const traits = useTraitsSelection(props.traitsInput);
  const sticky = useComposerDraftStore((store) => store.stickyOptionsByModelByProvider);
  const [settings, setSettings] = useState(readSettings);
  const [viewedInstanceId, setViewedInstanceId] = useState<string | null>(null);
  const [legacyExpanded, setLegacyExpanded] = useState<boolean | null>(null);
  const [usingNative, setUsingNative] = useState(false);
  const [placement, setPlacement] = useState<{
    anchor: NonNullable<ReturnType<typeof computePanelAnchor>>;
    maxHeight: string;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreTriggerFocus = useRef(false);
  const closeNativePicker = useStableCallback(() => {
    restoreTriggerFocus.current = true;
    setUsingNative(false);
    setViewedInstanceId(null);
    setLegacyExpanded(null);
    props.onModelPickerOpenChange(false);
  });
  const effortControl = traits.descriptors.find(
    (descriptor) => isReasoningControl(descriptor) || isEffortDescriptor(descriptor),
  );
  const activeTraits: ActiveTraits = {
    effort: effortControl ? { descriptor: effortControl } : null,
    speedSelect: traits.selectDescriptors.find((item) => item.id === "serviceTier") ?? null,
    fastToggle: traits.fastModeDescriptor,
    ultracodeToggle: traits.booleanDescriptors.find((item) => item.id === "ultracode") ?? null,
    others: traits.descriptors.map((descriptor) => ({ descriptor })),
    modelIsUnavailable: traits.modelIsUnavailable,
    ultrathinkInBodyText: traits.ultrathinkInBodyText,
    ultrathinkPromptControlled: traits.ultrathinkPromptControlled,
    selectValue: (descriptor) => {
      const reported = traits.selectDescriptors.find((item) => item.id === descriptor.id);
      return reported
        ? traits.selectValue(reported)
        : traits.booleanDescriptors.find((item) => item.id === descriptor.id)?.currentValue;
    },
    listOptions: (descriptor) => {
      const reported = traits.selectDescriptors.find((item) => item.id === descriptor.id);
      return reported ? selectableProviderOptionChoices(reported) : [];
    },
    changeBoolean: traits.changeBoolean,
    changeSelect: (descriptor, value) => {
      const reported = traits.selectDescriptors.find((item) => item.id === descriptor.id);
      if (reported) traits.changeSelect(reported, value);
    },
  };
  const entries = props.providerInstanceEntries.map((entry) => {
    const options = props.modelOptionsByInstance.get(entry.instanceId);
    if (!options) return entry;
    const installed = new Map(entry.models.map((model) => [model.slug, model]));
    return {
      ...entry,
      models: options.map((option) => ({ ...installed.get(option.slug), ...option })),
    };
  });
  const host: BridgeHost = {
    instanceEntries: entries,
    modelOptionsByInstance: props.composerModelOptions ?? {},
    stickyOptionsByModelByProvider: sticky,
    selectedInstanceId: props.selectedInstanceId,
    selectedModel: props.selectedModelForPickerWithCustomFallback,
    lockedProvider: props.lockedProvider,
    lockedContinuationGroupKey: props.lockedContinuationGroupKey,
    multipleModelsEnabled: props.multipleModelsEnabled,
    multipleModelSelections: props.multipleModelSelections,
    showProviderUnavailable: props.showProviderUnavailable,
    disabled: props.isSendBusy,
    activeTraits,
    selectModel: (id, slug) => {
      props.onMultipleModelSelectionsChange(null);
      props.onProviderModelSelect(ProviderInstanceId.make(id), slug, { focusComposer: false });
    },
    openNativePicker: () => {
      setUsingNative(true);
      props.onModelPickerOpenChange(true);
    },
    closeNativePicker,
    getModelDisabledReason: (id, slug) =>
      props.getModelDisabledReason(ProviderInstanceId.make(id), slug),
  };

  if (window.desktopBridge) {
    return (
      <>
        <ComposerLeadingControls {...props} />
        <DesktopCapsule host={host} open={props.modelPickerOpen} />
        {props.nativePicker}
      </>
    );
  }

  const view = buildCapsuleViewModel(host, props.modelPickerOpen ? viewedInstanceId : null, {
    triggerOnly: !props.modelPickerOpen,
  });
  const activeTab = view.tabs.find((tab) => tab.current);
  const activeModelIsKnown = host.instanceEntries
    .find((entry) => entry.instanceId === view.activeInstanceId)
    ?.models.some((model) => model.slug === view.activeModelSlug);
  const explicitNative = usingNative && props.modelPickerOpen;
  if (
    view.fallbackToNative ||
    !activeTab ||
    !activeModelIsKnown ||
    traits.modelIsUnavailable ||
    explicitNative
  ) {
    return (
      <>
        <ComposerLeadingControls {...props} />
        {explicitNative
          ? cloneElement(props.nativePicker, {
              onOpenChange: (open: boolean) => {
                if (open) props.onModelPickerOpenChange(true);
                else host.closeNativePicker?.();
              },
            })
          : props.nativePicker}
      </>
    );
  }

  const triggerLabel = effortLabel(view.trigger.effortId, view.trigger.effortLabel, m);
  const legacyOpen = legacyExpanded ?? view.activeIsLegacy;
  const setOpen = (open: boolean) => {
    const trigger = triggerRef.current;
    const window = trigger?.ownerDocument.defaultView;
    if (open && trigger && window) {
      const rect = trigger.getBoundingClientRect();
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const position = computePanelAnchor(
        rect,
        viewport,
        trigger.closest("form")?.getBoundingClientRect(),
      );
      const styles = resolvePanelPlacement(position, 320, viewport.width);
      if (position && styles) setPlacement({ anchor: position, maxHeight: styles.maxHeight });
    }
    setViewedInstanceId(null);
    setLegacyExpanded(null);
    props.onModelPickerOpenChange(open);
  };

  const focusShortcutTarget = (target: ReturnType<typeof takeOpenTarget>) => {
    if (target === "effort")
      panelRef.current?.querySelector<HTMLInputElement>('input[type="range"]:enabled')?.focus();
    if (target === "permissions")
      panelRef.current
        ?.querySelector<HTMLButtonElement>("[data-composer-permissions-trigger]")
        ?.click();
  };

  const selectModel = (instanceId: string | null, model: string) => {
    if (instanceId && !host.disabled) host.selectModel?.(instanceId, model);
  };

  const renderRow = (row: (typeof view.rows)[number]) => {
    const rowEffort = effortLabel(row.effortId, row.effortLabel, m);
    const reason = row.disabledReason ? m(row.disabledReason) : null;
    const button = (
      <button
        type="button"
        className="t3c-row"
        aria-pressed={row.isActive}
        aria-disabled={row.disabled || host.disabled}
        onClick={() => {
          if (!row.disabled) selectModel(row.instanceId, row.slug);
        }}
      >
        <span className="t3c-dot" aria-hidden="true" style={{ backgroundColor: row.dotColor }} />
        <span className="t3c-model-name">{row.name}</span>
        {rowEffort ? <span className="t3c-level">{rowEffort}</span> : null}
        {row.badge ? <span className="t3c-badge">{row.badge}</span> : null}
        {row.isActive ? <CheckIcon aria-hidden="true" /> : null}
      </button>
    );
    return reason ? (
      <SharedTooltipTrigger key={row.baseSlug} render={button} label={reason} />
    ) : (
      cloneElement(button, { key: row.baseSlug })
    );
  };

  return (
    <>
      <ComposerLeadingControls {...props} hideContextUsageRing />
      <Popover
        open={props.modelPickerOpen && !view.trigger.disabled}
        onOpenChange={setOpen}
        onOpenChangeComplete={(open) => {
          if (!open) return;
          focusShortcutTarget(takeOpenTarget(triggerRef.current));
          const config = registry.get(serverEnvironment.configValueAtom(props.environmentId));
          if (config?.environment.capabilities.modelCatalogRefresh) {
            void refreshProviders({
              environmentId: props.environmentId,
              input: { modelCatalogOnly: true },
            });
          }
        }}
      >
        <PopoverTrigger
          render={
            <ComposerControl
              ref={(node) => {
                triggerRef.current = node;
                if (node && restoreTriggerFocus.current) {
                  restoreTriggerFocus.current = false;
                  node.focus({ preventScroll: true });
                }
              }}
              size={props.composerControlsCollapsed ? "xs" : "sm"}
              className="t3c-trigger"
              aria-label={view.trigger.modelName || gt`Choose model`}
              data-chat-provider-model-picker="true"
              data-composer-shortcut={props.nativePicker.props.triggerShortcuts}
              disabled={view.trigger.disabled}
              onClick={(event) => {
                if (!props.modelPickerOpen) return;
                const target = takeOpenTarget(triggerRef.current);
                if (!target) return;
                (
                  event as MouseEvent<HTMLButtonElement> & { preventBaseUIHandler?: () => void }
                ).preventBaseUIHandler?.();
                focusShortcutTarget(target);
              }}
            />
          }
        >
          <ContextUsageRing threadRef={props.routeThreadRef} />
          <ProviderIcon {...activeTab} />
          {view.trigger.leadingBadge === "orchestrator" ? <OrbitIcon aria-hidden="true" /> : null}
          {view.trigger.leadingBadge === "fast" ? <BoltIcon aria-hidden="true" /> : null}
          <span className="t3c-model-name" data-chat-provider-model-picker-label="true">
            {view.trigger.modelName || gt`Choose model`}
          </span>
          {triggerLabel ? (
            <span className="t3c-level" data-composer-effort-summary>
              {triggerLabel}
            </span>
          ) : null}
          <ChevronDownIcon aria-hidden="true" />
        </PopoverTrigger>
        <PopoverPopup
          ref={panelRef}
          padding="none"
          side={placement?.anchor.placement === "below" ? "bottom" : "top"}
          align={placement?.anchor.align ?? (props.composerControlsCollapsed ? "start" : "end")}
          sideOffset={6}
          style={{ maxHeight: placement?.maxHeight }}
          aria-label={gt`Choose model`}
          onKeyDown={(event) => {
            const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (!delta || !(event.target instanceof HTMLButtonElement)) return;
            const targets = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                ".t3c-tab:not([aria-disabled=true]), .t3c-row:not([aria-disabled=true]), .t3c-legacy-toggle",
              ),
            );
            const index = targets.indexOf(event.target);
            if (index < 0) return;
            const next = targets[(index + delta + targets.length) % targets.length];
            event.preventDefault();
            next?.focus();
          }}
          {...menuProps}
        >
          <div className="t3c-panel t3c-panel-content">
            <div className="t3c-header">
              <div className="t3c-tabs" role="group" aria-label={gt`Providers`}>
                {view.tabs.map((tab) => (
                  <SharedTooltipTrigger
                    key={tab.instanceId}
                    label={tab.disabledReason ? m(tab.disabledReason) : tab.label}
                    render={
                      <button
                        type="button"
                        className="t3c-tab"
                        aria-label={tab.label}
                        aria-pressed={tab.active}
                        aria-disabled={tab.disabled}
                        data-current={tab.current || undefined}
                        onClick={() => {
                          if (tab.disabled) return;
                          setViewedInstanceId(tab.instanceId);
                          setLegacyExpanded(null);
                        }}
                      />
                    }
                  >
                    <ProviderIcon {...tab} />
                    {tab.duplicateDriver ? (
                      <span className="t3c-instance-label">{tab.label}</span>
                    ) : null}
                  </SharedTooltipTrigger>
                ))}
              </div>
              <SharedTooltipTrigger
                label={gt`Open native model picker`}
                render={
                  <button
                    type="button"
                    className="t3c-tab"
                    aria-label={gt`Open native model picker`}
                    onClick={host.openNativePicker}
                  />
                }
              >
                <NativePickerIcon />
              </SharedTooltipTrigger>
            </div>
            <div className="t3c-model-scroll" key={view.viewedInstanceId}>
              {view.rows.filter((row) => !row.isLegacy).map(renderRow)}
              {view.legacyCount ? (
                <button
                  type="button"
                  className="t3c-legacy-toggle"
                  aria-expanded={legacyOpen}
                  onClick={() => setLegacyExpanded(!legacyOpen)}
                >
                  <ChevronDownIcon aria-hidden="true" />
                  {gt`Legacy models`} <span className="t3c-note">{view.legacyCount}</span>
                </button>
              ) : null}
              {legacyOpen ? view.rows.filter((row) => row.isLegacy).map(renderRow) : null}
            </div>
            {view.middleSlot.kind === "orchestrator" ? (
              <OrchestratorSwitch
                slot={view.middleSlot}
                settings={settings}
                onToggle={(model) => selectModel(view.viewedInstanceId, model)}
              />
            ) : view.middleSlot.kind === "secondary" ? (
              <SecondaryCapsules
                slot={view.middleSlot}
                onChange={(id, value) => {
                  const descriptor = traits.descriptors.find((item) => item.id === id);
                  if (descriptor?.type === "boolean" && typeof value === "boolean")
                    traits.changeBoolean(id, value);
                  if (descriptor?.type === "select" && typeof value === "string")
                    traits.changeSelect(descriptor, value);
                }}
              />
            ) : null}
            {view.effortBar ? (
              <EffortSlider
                key={`${view.viewedInstanceId}:${view.activeModelSlug}`}
                bar={view.effortBar}
                settings={settings}
                onChoose={(id) => {
                  if (effortControl?.type === "boolean")
                    traits.changeBoolean(effortControl.id, id === "on");
                  if (effortControl?.type === "select") traits.changeSelect(effortControl, id);
                }}
              />
            ) : null}
            <EffortSettings
              settings={settings}
              orchestrator={view.middleSlot.kind === "orchestrator"}
              onChange={(next) => {
                setSettings(next);
                writeSettings(next);
              }}
            />
            {props.compatibleRuntimeModeOptions.length > 0 ? (
              <ComposerPickerFooter
                traits={null}
                runtimeMode={props.compatibleRuntimeMode}
                runtimeModeOptions={props.compatibleRuntimeModeOptions}
                onRuntimeModeChange={props.handleRuntimeModeChange}
              />
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
}

const loadDesktopCapsule = () => import("../../../../vendor/model-capsule/model_capsule.js");

function DesktopCapsule({ host, open }: { host: BridgeHost; open: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const capsule = useRef<ReturnType<typeof createModelCapsule> | null>(null);
  const latest = useRef({ ...host, modelPickerOpen: open });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the original desktop popover synchronized with the provider catalog.
  useLayoutEffect(() => {
    latest.current = { ...host, modelPickerOpen: open };
    capsule.current?.sync(latest.current);
  }, [host, open]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The desktop capsule owns a shadow root and native event listeners.
  useLayoutEffect(() => {
    const container = anchor.current?.parentElement;
    if (!container) return;
    let disposed = false;
    void loadDesktopCapsule()
      .then(({ createModelCapsule }) => {
        if (!disposed) capsule.current = createModelCapsule(container, latest.current);
      })
      .catch(() => {
        // The built-in picker stays usable when the optional desktop chunk cannot load.
      });
    return () => {
      disposed = true;
      capsule.current?.dispose();
      capsule.current = null;
    };
  }, []);
  return <span ref={anchor} hidden />;
}
