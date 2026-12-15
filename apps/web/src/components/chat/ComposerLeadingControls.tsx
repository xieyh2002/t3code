import type { ComponentProps } from "react";

import type { ComposerControlsBar } from "./ComposerControlsBar";
import { ComposerFooterModeControls } from "./ComposerFooterControls";
import { ContextUsageRing } from "./contextUsage/ContextUsageRing";

type LeadingControlsProps = { hideContextUsageRing?: boolean } & Pick<
  ComponentProps<typeof ComposerControlsBar>,
  | "permissionsAtAttachment"
  | "routeThreadRef"
  | "compatibleRuntimeMode"
  | "compatibleRuntimeModeOptions"
  | "defaultRuntimeMode"
  | "composerControlsCollapsed"
  | "composerControlsHidden"
  | "handleRuntimeModeChange"
>;

export function composerShortcuts(ownsModeShortcut: boolean) {
  return ownsModeShortcut ? "composer.effort composer.mode" : "composer.effort";
}

export function ComposerLeadingControls(props: LeadingControlsProps) {
  const contextUsageRing = <ContextUsageRing threadRef={props.routeThreadRef} />;
  const inlineRuntimeMode =
    !props.permissionsAtAttachment && props.compatibleRuntimeModeOptions.length > 0 ? (
      <ComposerFooterModeControls
        runtimeMode={props.compatibleRuntimeMode}
        runtimeModeOptions={props.compatibleRuntimeModeOptions}
        onRuntimeModeChange={props.handleRuntimeModeChange}
        size={props.composerControlsCollapsed ? "xs" : "sm"}
        accessDisplay={props.composerControlsCollapsed ? "icon" : "label"}
        hidden={props.composerControlsHidden}
        emphasized={props.compatibleRuntimeMode !== props.defaultRuntimeMode}
      />
    ) : null;
  return (
    <>
      {props.hideContextUsageRing ? null : contextUsageRing}
      {inlineRuntimeMode}
    </>
  );
}
