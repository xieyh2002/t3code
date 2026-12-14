// oxlint-disable shadcn/no-unknown-classes -- These component classes are defined in capsule.css.
import { T, useMessages } from "gt-react";
import { CircleDotIcon, OrbitIcon, TriangleIcon } from "lucide-react";

import type { buildCapsuleViewModel } from "./adapter";
import type { Settings } from "./effortEngine";
import { useMotionSurface } from "./EffortSlider";

export function OrchestratorSwitch({
  slot,
  settings,
  onToggle,
}: {
  slot: Extract<ReturnType<typeof buildCapsuleViewModel>["middleSlot"], { kind: "orchestrator" }>;
  settings: Settings;
  onToggle: (target: string) => void;
}) {
  const m = useMessages();
  const { canvasRef, play } = useMotionSurface(
    slot.checked ? 1 : 0,
    slot.modelName,
    settings,
    true,
  );
  const Icon =
    settings.orchestratorIcon === "prism"
      ? TriangleIcon
      : settings.orchestratorIcon === "gravity"
        ? OrbitIcon
        : settings.orchestratorIcon === "semicircle"
          ? CircleDotIcon
          : null;
  const reason = slot.tooltip ? m(slot.tooltip) : null;
  return (
    <div className="t3c-middle">
      <button
        type="button"
        role="switch"
        aria-checked={slot.checked}
        aria-disabled={slot.disabled}
        aria-description={reason ?? undefined}
        className="t3c-switch"
        data-mode={settings.orchestratorMode}
        onPointerEnter={() => play(slot.checked ? 1 : 0)}
        onPointerLeave={() => play(slot.checked ? 1 : 0)}
        onClick={() => {
          if (!slot.disabled && slot.targetSlug) {
            play(slot.checked ? 0 : 1);
            onToggle(slot.targetSlug);
          }
        }}
      >
        <canvas ref={canvasRef} className="t3c-canvas" aria-hidden="true" />
        <span>
          {Icon ? <Icon aria-hidden="true" /> : null} <T>Orchestrator</T>
        </span>
        <span className="t3c-switch-indicator" aria-hidden="true" />
      </button>
      {reason ? <div className="t3c-note">{reason}</div> : null}
    </div>
  );
}
