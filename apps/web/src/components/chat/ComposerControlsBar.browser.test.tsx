import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { useState, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { DraftId } from "~/composerDraftStore";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { render, stubGlobal } from "../../../test/render";
import { ComposerControlsBar } from "./ComposerControlsBar";
import { resolveRuntimeModeOption } from "./runtimeModeConfig";

const environmentId = EnvironmentId.make("local");
const codex = ProviderInstanceId.make("codex");
const model = { instanceId: codex, model: "gpt" };
const noop = () => {};

const props = {
  environmentId,
  workspaceCwd: null,
  routeKind: "draft",
  routeThreadRef: { environmentId, threadId: ThreadId.make("new-thread") },
  draftId: null,
  selectedProvider: ProviderDriverKind.make("codex"),
  selectedInstanceId: codex,
  selectedModel: model.model,
  selectedProviderModels: [],
  composerModelOptions: null,
  reportedModelSelection: null,
  promptUltrathink: "none",
  onPromptEdit: noop,
  effortDisplay: "bars",
  permissionsShownInStrip: true,
  compatibleRuntimeMode: "full-access",
  defaultRuntimeMode: "full-access",
  compatibleRuntimeModeOptions: [
    resolveRuntimeModeOption("full-access"),
    resolveRuntimeModeOption("approval-required"),
  ],
  composerControlsCollapsed: false,
  composerControlsHidden: false,
  restingHiddenBlockCount: 1,
  iconOnlyBlockCount: 0,
  showProviderUnavailable: false,
  providerSetupInstanceId: undefined,
  onOpenProviderSetup: noop,
  onAddProvider: undefined,
  providerCatalogPending: false,
  isSendBusy: false,
  multipleModelsEnabled: false,
  multipleModelSelections: [],
  onMultipleModelSelectionsChange: noop,
  selectedModelSelection: model,
  onProviderModelSelect: noop,
  activeThreadModelSelection: null,
  selectedModelForPickerWithCustomFallback: model.model,
  lockedProvider: null,
  lockedContinuationGroupKey: null,
  providerInstanceEntries: [],
  keybindings: [],
  modelOptionsByInstance: new Map(),
  terminalOpen: false,
  modelPickerOpen: false,
  onModelPickerOpenChange: noop,
  modelPickerIconClassName: undefined,
  getModelDisabledReason: () => null,
} satisfies Omit<ComponentProps<typeof ComposerControlsBar>, "handleRuntimeModeChange">;

it("keeps one inline permissions shortcut when the resting block is folded", async () => {
  const changeMode = vi.fn();
  await using screen = await render(
    <ComposerControlsBar {...props} handleRuntimeModeChange={changeMode} />,
  );
  const permissions = screen.getByRole("button", { name: "Permissions: Full access" });
  await expect.element(permissions).toBeVisible();
  expect(
    screen.container.querySelectorAll('[data-composer-shortcut~="composer.mode"]'),
  ).toHaveLength(1);
  await userEvent.click(permissions);
  await userEvent.click(page.getByRole("menuitemradio", { name: "Supervised" }));
  expect(changeMode).toHaveBeenCalledExactlyOnceWith("approval-required");
  const supervised = page.getByRole("menuitemradio", { name: "Supervised" });
  await expect.element(supervised).not.toBeInTheDocument();
  await userEvent.click(permissions);
  await expect.element(supervised).toBeVisible();
  await screen.rerender(
    <ComposerControlsBar {...props} composerControlsHidden handleRuntimeModeChange={changeMode} />,
  );
  await expect.element(supervised).not.toBeInTheDocument();
  await screen.rerender(
    <ComposerControlsBar
      {...props}
      compatibleRuntimeModeOptions={[]}
      handleRuntimeModeChange={changeMode}
    />,
  );
  await expect.element(permissions).not.toBeInTheDocument();
});

it("提供商不可用时保留设置入口、单个上下文圆环和单个内联权限按钮", async () => {
  const open = vi.fn();
  await using screen = await render(
    <ComposerControlsBar
      {...props}
      showProviderUnavailable
      providerSetupInstanceId={codex}
      onOpenProviderSetup={open}
      handleRuntimeModeChange={noop}
    />,
  );
  expect(screen.getByRole("img", { name: "No context usage data yet" }).all()).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Permissions: Full access" }).all()).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Open provider settings" }));
  expect(open).toHaveBeenCalledExactlyOnceWith(codex);
});

const draftCapsuleModels: ReadonlyArray<ServerProviderModel> = [
  { slug: "gpt", name: "GPT", isCustom: false, isDefault: true, capabilities: null },
  { slug: "gpt-alt", name: "GPT Alt", isCustom: false, capabilities: null },
];

const draftCapsuleEntries = deriveProviderInstanceEntries([
  {
    instanceId: codex,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: draftCapsuleModels,
    slashCommands: [],
    skills: [],
  },
]);

const draftCapsuleModelOptions = new Map([
  [
    codex,
    [
      { slug: "gpt", name: "GPT", isCustom: false, isDefault: true },
      { slug: "gpt-alt", name: "GPT Alt", isCustom: false },
    ],
  ],
]);

function DraftCapsuleHarness({
  onModelPickerOpenChange,
  ...overrides
}: Partial<ComponentProps<typeof ComposerControlsBar>>) {
  const [open, setOpen] = useState(false);
  return (
    <ComposerControlsBar
      {...props}
      draftId={DraftId.make("draft-model-capsule")}
      selectedProviderModels={draftCapsuleModels}
      providerInstanceEntries={draftCapsuleEntries}
      modelOptionsByInstance={draftCapsuleModelOptions}
      multipleModelsEnabled
      multipleModelSelections={null}
      modelPickerOpen={open}
      onModelPickerOpenChange={(next) => {
        onModelPickerOpenChange?.(next);
        setOpen(next);
      }}
      handleRuntimeModeChange={noop}
      {...overrides}
    />
  );
}

it("renders ModelCapsule on draft threads in web and desktop modes while falling back for multi-model", async () => {
  {
    await using screen = await render(<DraftCapsuleHarness />);
    const trigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-chat-provider-model-picker="true"].t3c-trigger',
    );
    expect(trigger).not.toBeNull();

    await userEvent.click(trigger!);
    const openNativeButton = page.getByRole("button", { name: "Open native model picker" });
    await expect.element(openNativeButton).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(openNativeButton).not.toBeInTheDocument();

    await screen.rerender(
      <DraftCapsuleHarness
        multipleModelSelections={[model, { instanceId: codex, model: "gpt-alt" }]}
      />,
    );
    expect(screen.container.querySelector(".t3c-trigger")).toBeNull();
    expect(
      screen.container.querySelector('[data-chat-provider-model-picker="true"]'),
    ).not.toBeNull();
  }

  {
    using _bridge = stubGlobal("desktopBridge", { getClientSettings: async () => null });
    const onOpenChange = vi.fn();
    await using screen = await render(
      <DraftCapsuleHarness onModelPickerOpenChange={onOpenChange} />,
    );

    let capsuleHost: HTMLElement | null = null;
    await vi.waitFor(() => {
      capsuleHost = screen.container.querySelector<HTMLElement>(
        '[data-t3-model-capsule-host="true"]',
      );
      expect(capsuleHost).not.toBeNull();
      expect(capsuleHost?.shadowRoot?.querySelector(".dk-model-options") ?? null).not.toBeNull();
    });

    const nativeTrigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-chat-provider-model-picker="true"]',
    );
    expect(nativeTrigger).not.toBeNull();
    await userEvent.click(nativeTrigger!);

    await vi.waitFor(() => {
      expect(
        capsuleHost?.shadowRoot?.querySelector(".dk-model-options:popover-open") ?? null,
      ).not.toBeNull();
    });
    expect(onOpenChange).not.toHaveBeenCalledWith(true);
  }
});
