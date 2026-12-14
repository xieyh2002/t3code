// oxlint-disable shadcn/no-unknown-classes -- These component classes are defined in capsule.css.
import { useGT, useMessages } from "gt-react";
import { Settings2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";

import { type MessageResolver } from "~/i18n/messages";
import { composerFloatingLayerProps } from "../composerEventScope";
import { EFFORT_LEVEL_LABELS, type EffortBar } from "./adapter";
import { clamp, defaultSettings, detentIndex, effortSettings, type Settings } from "./effortEngine";
import { createMotionSurface, resolveMotionTheme } from "./motionThemes";

export function effortLabel(id: string | null, label: string | null, resolve: MessageResolver) {
  const known = id && Object.hasOwn(EFFORT_LEVEL_LABELS, id) ? EFFORT_LEVEL_LABELS[id] : undefined;
  return known ? resolve(known) : label;
}

export function useMotionSurface(
  value: number,
  model: string,
  settings: Settings,
  orchestrator = false,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const player = useRef<ReturnType<typeof createMotionSurface>>(null);
  const lastValue = useRef(value);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Owns the canvas and its visibility and reduced-motion subscriptions for this mount.
  useEffect(() => {
    if (!canvasRef.current) return;
    const track = canvasRef.current.parentElement;
    const surface = createMotionSurface(
      canvasRef.current,
      lastValue.current,
      orchestrator
        ? undefined
        : (position) => {
            if (position === null) track?.style.removeProperty("--t3c-motion-position");
            else track?.style.setProperty("--t3c-motion-position", String(position));
          },
    );
    player.current = surface;
    return () => {
      player.current = null;
      surface?.dispose();
    };
  }, [orchestrator]);

  const animateValue = useEffectEvent((next: number) => {
    if (next === lastValue.current) return;
    lastValue.current = next;
    player.current?.play(next, model, settings, orchestrator);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keyboard shortcuts and provider updates can change the range outside this component.
  useEffect(() => {
    animateValue(value);
  }, [value]);

  return {
    canvasRef,
    play: (next: number) => player.current?.play(next, model, settings, orchestrator),
  };
}

export function EffortSlider({
  bar,
  settings,
  onChoose,
}: {
  bar: EffortBar;
  settings: Settings;
  onChoose: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const drag = useRef<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const activeIndex = Math.max(
    0,
    bar.levels.findIndex((level) => level.id === bar.selectedId),
  );
  const index = Math.min(preview ?? activeIndex, bar.levels.length - 1);
  const level = bar.levels[index];
  const lastIndex = Math.max(1, bar.levels.length - 1);
  const fraction = Math.max(0, index) / lastIndex;
  const { canvasRef, play } = useMotionSurface(fraction, bar.modelName, settings);
  const label = gt`Reasoning effort`;
  const currentLabel = level ? (effortLabel(level.id, level.label, m) ?? label) : label;
  const reason = bar.lockedReason ? m(bar.lockedReason) : null;
  const { palette } = resolveMotionTheme(bar.modelName, settings);

  const choose = (next: number) => {
    const id = bar.levels[next]?.id;
    if (!bar.disabled && !bar.locked && id && id !== bar.selectedId) onChoose(id);
  };

  const pointerFraction = (event: PointerEvent<HTMLInputElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const position = clamp((event.clientX - rect.left - 12) / Math.max(1, rect.width - 24));
    return getComputedStyle(event.currentTarget).direction === "rtl" ? 1 - position : position;
  };

  return (
    <div className="t3c-effort">
      <div className="t3c-effort-caption">
        <span>{label}</span>
        <strong>{currentLabel}</strong>
      </div>
      <div
        className="t3c-effort-track"
        data-ticks={settings.ticks}
        data-locked={bar.locked || bar.disabled || undefined}
      >
        <span
          className="t3c-track-fill"
          style={{
            inlineSize: `${fraction * 100}%`,
            background: `linear-gradient(100deg, ${palette[1]}, ${palette[2]})`,
          }}
        />
        <canvas ref={canvasRef} className="t3c-canvas" aria-hidden="true" />
        <div className="t3c-ticks" aria-hidden="true">
          {bar.levels.map((stop, i) => (
            <span key={stop.id} data-reached={i <= index || undefined} />
          ))}
        </div>
        <span
          className="t3c-knob"
          aria-hidden="true"
          style={{
            insetInlineStart: `calc(12px + (100% - 24px) * var(--t3c-motion-position, ${fraction}))`,
          }}
        />
        <input
          type="range"
          min={0}
          max={lastIndex}
          value={Math.max(0, index)}
          disabled={bar.disabled || bar.locked}
          aria-label={label}
          aria-valuetext={currentLabel}
          aria-description={reason ?? undefined}
          onChange={(event) => choose(event.currentTarget.valueAsNumber)}
          onPointerEnter={() => play(fraction)}
          onPointerLeave={() => play(fraction)}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            const next = pointerFraction(event);
            const target = detentIndex(next, bar.levels.length);
            drag.current = next;
            setPreview(target);
            play(next);
          }}
          onPointerMove={(event) => {
            const previous = drag.current;
            if (previous === null || !event.currentTarget.hasPointerCapture(event.pointerId))
              return;
            const next = pointerFraction(event);
            if (next === previous) return;
            drag.current = next;
            setPreview(detentIndex(next, bar.levels.length));
            play(next);
          }}
          onPointerUp={(event) => {
            const previous = drag.current;
            if (previous === null || !event.currentTarget.hasPointerCapture(event.pointerId))
              return;
            const target = detentIndex(pointerFraction(event), bar.levels.length);
            drag.current = null;
            setPreview(null);
            choose(target);
            play(target / lastIndex);
          }}
          onLostPointerCapture={() => {
            if (drag.current === null) return;
            drag.current = null;
            setPreview(null);
            play(activeIndex / lastIndex);
          }}
        />
      </div>
      {reason ? <div className="t3c-note">{reason}</div> : null}
    </div>
  );
}

export function EffortSettings({
  settings,
  onChange,
  orchestrator,
}: {
  settings: Settings;
  onChange: (settings: Settings) => void;
  orchestrator: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const fields = Object.entries(effortSettings).filter(
    ([key]) => !key.startsWith("orchestrator") || orchestrator,
  );
  return (
    <details className="t3c-settings" {...composerFloatingLayerProps}>
      <summary>
        <Settings2Icon aria-hidden="true" />
        {gt`Effort appearance`}
      </summary>
      <div className="t3c-settings-fields">
        {fields.map(([key, field]) => (
          <label key={key}>
            {m(field.label)}
            <select
              value={settings[key as keyof Settings]}
              onChange={(event) => onChange({ ...settings, [key]: event.currentTarget.value })}
            >
              {Object.entries(field.options).map(([value, label]) => (
                <option key={value} value={value}>
                  {m(label)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button
          type="button"
          className="t3c-button"
          onClick={() => onChange(defaultSettings)}
        >{gt`Restore defaults`}</button>
      </div>
    </details>
  );
}
