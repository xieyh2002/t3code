import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { BotRole, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { runtimeModeConfig, runtimeModeDenial } from "../chat/runtimeModeConfig";
import { CrewModelField } from "../crew/CrewModelPicker";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { botRuntimeMode, type BotForm } from "./state";

export function BotFields({
  environmentId,
  role,
  value,
  onChange,
  creating,
  disabled,
  cwd,
  slugError,
}: {
  environmentId: EnvironmentId;
  role: BotRole;
  value: BotForm;
  onChange: (patch: Partial<BotForm>) => void;
  creating?: boolean;
  disabled: boolean;
  cwd: string | null;
  slugError?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const prefix = useId();
  const settings = useEnvironmentSettings(environmentId);
  const providers = resolveProvidersForCwd(useEnvironmentProviders().get(environmentId) ?? [], cwd);
  const entries = providerInstanceEntriesFor(providers, settings, value.projectId).filter(
    isProviderInstancePickerReady,
  );
  const models = getCustomModelOptionsByInstance(settings, providers);
  const policy = useManagedPolicy(environmentId);
  const { modes, supported } = botRuntimeMode(
    value.runtimeMode,
    value.model?.instanceId,
    providers,
  );
  return (
    <div className="grid min-w-0 gap-4">
      <label className="grid gap-1 text-sm font-medium" htmlFor={prefix + "-name"}>
        <T>Name</T>
        <Input
          id={prefix + "-name"}
          value={value.name}
          required
          readOnly={disabled}
          onChange={(e) => onChange({ name: e.currentTarget.value })}
        />
      </label>
      <label className="grid gap-1 text-sm font-medium" htmlFor={prefix + "-slug"}>
        <T>Slug</T>
        <Input
          id={prefix + "-slug"}
          value={value.slug}
          required
          minLength={2}
          maxLength={32}
          pattern="[a-z0-9][a-z0-9\x2d]{1,31}"
          readOnly={!creating || disabled}
          aria-invalid={slugError || undefined}
          aria-describedby={creating ? prefix + "-slug-hint" : undefined}
          onChange={(e) => onChange({ slug: e.currentTarget.value })}
        />
        {creating && (
          <span className="text-xs font-normal text-muted-foreground" id={prefix + "-slug-hint"}>
            <T>Use 2–32 lowercase letters, numbers, or hyphens. Start with a letter or number.</T>
          </span>
        )}
      </label>
      <label className="grid gap-1 text-sm font-medium" htmlFor={prefix + "-description"}>
        <T>One-line capability description</T>
        <Input
          id={prefix + "-description"}
          value={value.description}
          readOnly={disabled}
          onChange={(e) => onChange({ description: e.currentTarget.value })}
        />
        {role === "specialist" && (
          <span className="text-xs font-normal text-muted-foreground">
            <T>
              Other projects can see the name, slug, and description when this specialist is
              enabled.
            </T>
          </span>
        )}
      </label>
      {!creating && (
        <div className="flex items-center gap-2">
          <Switch
            id={prefix + "-enabled"}
            checked={value.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => onChange({ enabled })}
          />
          <label htmlFor={prefix + "-enabled"}>
            <T>Enabled</T>
          </label>
        </div>
      )}
      <CrewModelField
        environmentId={environmentId}
        label={gt`Model and options`}
        cwd={cwd}
        value={value.model}
        entries={entries}
        models={models}
        disabled={disabled}
        onChange={(model) => onChange({ model })}
      />
      <div className="grid gap-1 text-sm">
        <label className="font-medium" htmlFor={prefix + "-mode"}>
          <T>Runtime mode</T>
        </label>
        <Select
          disabled={disabled}
          value={value.runtimeMode}
          onValueChange={(runtimeMode) => {
            if (runtimeMode) onChange({ runtimeMode });
          }}
        >
          <SelectTrigger
            id={prefix + "-mode"}
            aria-invalid={!supported || undefined}
            aria-describedby={supported ? undefined : prefix + "-mode-error"}
          >
            <SelectValue>{m(runtimeModeConfig[value.runtimeMode].label)}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {Object.keys(runtimeModeConfig).map((key) => {
              const mode = key as BotForm["runtimeMode"];
              return (
                <SelectItem
                  key={mode}
                  value={mode}
                  disabled={!modes.includes(mode) || !!runtimeModeDenial(policy, mode, m)}
                >
                  {m(runtimeModeConfig[mode].label)}
                </SelectItem>
              );
            })}
          </SelectPopup>
        </Select>
        <p className="text-xs text-muted-foreground">
          {m(runtimeModeConfig[value.runtimeMode].description)}
        </p>
        {!supported && (
          <p id={prefix + "-mode-error"} role="alert" className="text-xs text-destructive">
            <T>The selected provider does not support this runtime mode.</T>
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {runtimeModeDenial(policy, value.runtimeMode, m)}
        </p>
      </div>
    </div>
  );
}
