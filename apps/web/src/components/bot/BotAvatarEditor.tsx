import { BOT_AVATAR_DEFAULT, type Bot, type EnvironmentId } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  AvatarIllustration,
  avatarAccents,
  avatarMascots,
  BotAvatar,
  defaultAvatarPreset,
} from "./BotAvatar";
import { avatarImageTypes, prepareAvatarImage } from "./avatarImage";
import type { BotAvatarChoice } from "./avatarState";

const mascotNames = {
  owl: msg("Owl"),
  penguin: msg("Penguin"),
  beaver: msg("Beaver"),
};
const accentNames = {
  info: msg("Blue"),
  success: msg("Green"),
  warning: msg("Amber"),
  guest: msg("Magenta"),
};
const swatches = {
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  guest: "bg-guest",
};
const imageErrors = {
  format: msg("Choose a PNG, JPG, or WebP image."),
  read: msg("Could not read this image. Choose another one."),
  size: msg("This image is too large. Choose a smaller one."),
  encode: msg("Could not process the image. Try again."),
};

export function BotAvatarEditor({
  bot,
  environmentId,
  value,
  onChange,
  onProcessing,
  onOpen,
  disabled,
  openDisabled = disabled,
  unavailable,
  creating = false,
}: {
  bot: Pick<Bot, "role" | "slug" | "enabled"> & Partial<Pick<Bot, "id">>;
  environmentId: EnvironmentId;
  value: BotAvatarChoice;
  onChange: (avatar: BotAvatarChoice) => void;
  onProcessing: (active: boolean) => void;
  onOpen?: () => void;
  disabled: boolean;
  openDisabled?: boolean;
  unavailable: string | null;
  creating?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const selection = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<keyof typeof imageErrors | null>(null);
  const preset = value.kind === "preset" ? value : defaultAvatarPreset(bot);
  const describedBy = error ? id + "-error" : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Invalidate image decoding when the editor unmounts.
  useEffect(
    () => () => {
      selection.current += 1;
    },
    [],
  );

  function cancelSelection() {
    selection.current += 1;
    setError(null);
    setProcessing(false);
    onProcessing(false);
  }
  function choose(avatar: BotAvatarChoice) {
    cancelSelection();
    onChange(avatar);
  }

  return (
    <section
      className="grid min-w-0 gap-3"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !expanded) return;
        event.stopPropagation();
        event.preventDefault();
        if (!event.repeat) {
          setExpanded(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0">
          <BotAvatar
            bot={bot}
            avatar={value}
            environmentId={environmentId}
            size={creating && !expanded ? "compact" : "preview"}
            editable={!creating}
          />
        </div>
        <div className="grid min-w-0 justify-items-start gap-1">
          {!creating && (
            <p className="text-sm font-medium">
              <T>Avatar</T>
            </p>
          )}
          <Button
            ref={trigger}
            type="button"
            size="sm-touch"
            variant={expanded ? "ghost" : "outline"}
            disabled={openDisabled && !expanded}
            aria-expanded={expanded}
            aria-controls={id}
            onKeyDown={(event) => {
              if (event.key === "Escape" && event.repeat) {
                event.stopPropagation();
                event.preventDefault();
              }
            }}
            onClick={() => {
              if (!expanded) onOpen?.();
              setExpanded(!expanded);
            }}
          >
            {expanded ? (
              <T>Collapse</T>
            ) : creating ? (
              <T>Set avatar (optional)</T>
            ) : (
              <T>Change avatar</T>
            )}
          </Button>
          {!creating && (
            <p className="text-xs text-muted-foreground">
              <T>Applies after saving configuration.</T>
            </p>
          )}
          {unavailable && <p className="text-xs text-muted-foreground">{unavailable}</p>}
        </div>
      </div>
      <div id={id} hidden={!expanded}>
        <div className="grid gap-3">
          <div className="grid gap-1 text-sm">
            <p className="font-medium">
              <T>Built-in presets</T>
            </p>
            <p role="status" className="text-xs text-muted-foreground">
              {value.kind === "default"
                ? gt`Follows the Bot role`
                : value.kind === "preset"
                  ? gt`Built-in preset selected`
                  : gt`Custom image selected`}
            </p>
          </div>
          <fieldset disabled={disabled} className="min-w-0">
            <legend className="text-sm">
              <T>Mascot</T>
            </legend>
            <div className="flex flex-wrap gap-1">
              {avatarMascots.map((mascot) => (
                <AvatarRadio
                  key={mascot}
                  name={id + "-mascot"}
                  label={m(mascotNames[mascot])}
                  checked={value.kind === "preset" && value.mascot === mascot}
                  select={() => choose({ ...preset, mascot })}
                >
                  <AvatarIllustration mascot={mascot} accent={preset.accent} />
                </AvatarRadio>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={disabled} className="min-w-0">
            <legend className="text-sm">
              <T>Color palette</T>
            </legend>
            <div className="flex flex-wrap gap-1">
              {avatarAccents.map((accent) => (
                <AvatarRadio
                  key={accent}
                  name={id + "-accent"}
                  label={m(accentNames[accent])}
                  checked={value.kind === "preset" && value.accent === accent}
                  select={() => choose({ ...preset, accent })}
                >
                  <span
                    aria-hidden="true"
                    className={cn("block size-full rounded-lg", swatches[accent])}
                  />
                </AvatarRadio>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={picker}
              hidden
              type="file"
              accept={avatarImageTypes}
              disabled={disabled}
              aria-label={gt`Upload image`}
              onChange={async (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = "";
                if (!file || disabled) return;
                const ticket = ++selection.current;
                setError(null);
                setProcessing(true);
                onProcessing(true);
                const result = await prepareAvatarImage(file, input.ownerDocument).catch(() => ({
                  error: "read" as const,
                }));
                if (ticket !== selection.current || picker.current !== input || input.disabled) {
                  if (ticket !== selection.current || picker.current !== input) return;
                  cancelSelection();
                  return;
                }
                setProcessing(false);
                onProcessing(false);
                if ("image" in result) onChange(result.image);
                else setError(result.error);
              }}
            />
            <Button
              type="button"
              size="sm-touch"
              variant="outline"
              disabled={disabled}
              aria-describedby={describedBy}
              onClick={() => picker.current?.click()}
            >
              <T>Upload image</T>
            </Button>
            <Button
              type="button"
              size="sm-touch"
              variant="ghost"
              disabled={disabled || (value.kind === "default" && !processing)}
              onClick={() => choose(BOT_AVATAR_DEFAULT)}
            >
              <T>Restore default</T>
            </Button>
          </div>
          {processing && (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Processing image…</T>
            </p>
          )}
          {error && (
            <p id={describedBy} role="alert" className="text-xs text-destructive">
              {m(imageErrors[error])}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function AvatarRadio({
  name,
  label,
  checked,
  select,
  children,
}: {
  name: string;
  label: string;
  checked: boolean;
  select: () => void;
  children: ReactNode;
}) {
  return (
    <label className="relative grid min-h-11 min-w-11 cursor-pointer place-items-center gap-1 rounded-lg px-2 py-1 text-xs has-disabled:cursor-default has-disabled:opacity-60">
      <input
        name={name}
        type="radio"
        checked={checked}
        aria-label={label}
        onChange={select}
        className="absolute inset-0 size-full cursor-pointer disabled:cursor-default appearance-none rounded-lg checked:ring-1 checked:ring-inset checked:ring-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-2"
      />
      <span className="pointer-events-none relative block size-8">
        {children}
        {checked && (
          <span className="absolute right-0 bottom-0 grid size-4 place-items-center rounded-full bg-background text-foreground">
            <CheckIcon aria-hidden="true" className="size-3" />
          </span>
        )}
      </span>
      <span className="pointer-events-none">{label}</span>
    </label>
  );
}
