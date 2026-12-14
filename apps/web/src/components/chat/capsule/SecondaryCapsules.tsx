// oxlint-disable shadcn/no-unknown-classes -- These component classes are defined in capsule.css.
import { useGT, useMessages } from "gt-react";
import { BoltIcon, DatabaseIcon, Settings2Icon, WorkflowIcon } from "lucide-react";
import type { buildCapsuleViewModel } from "./adapter";

export function SecondaryCapsules({
  slot,
  onChange,
}: {
  slot: Extract<ReturnType<typeof buildCapsuleViewModel>["middleSlot"], { kind: "secondary" }>;
  onChange: (id: string, value: boolean | string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const reason = slot.items.find((item) => item.tooltip)?.tooltip;
  return (
    <div className="t3c-middle">
      <div className="t3c-secondary">
        {slot.items.map((item) => {
          const Icon =
            item.icon === "bolt"
              ? BoltIcon
              : item.icon === "ultracode"
                ? WorkflowIcon
                : item.icon === "context"
                  ? DatabaseIcon
                  : Settings2Icon;
          const label =
            item.icon === "bolt" ? gt({ context: "response speed" })`Fast` : m(item.label);
          return (
            <button
              key={item.id}
              type="button"
              className="t3c-button"
              aria-pressed={item.active}
              aria-disabled={item.disabled}
              aria-description={item.tooltip ? m(item.tooltip) : undefined}
              onClick={() => {
                if (!item.disabled && item.nextValue !== undefined)
                  onChange(item.id, item.nextValue);
              }}
            >
              <Icon aria-hidden="true" /> {label}
              {item.activeLabel && item.icon === "options" ? (
                <span className="t3c-note">{item.activeLabel}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {reason ? <div className="t3c-note">{m(reason)}</div> : null}
    </div>
  );
}
