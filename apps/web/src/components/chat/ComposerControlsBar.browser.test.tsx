import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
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
