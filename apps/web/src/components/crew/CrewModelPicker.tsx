import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  CREW_WS_METHODS,
  type ModelSelection,
  type ProjectId,
  type ScopedThreadRef,
  type CrewMember,
} from "@t3tools/contracts";
import {
  createModelSelection,
  pickModelSelection,
  modelSelectionsEqual,
} from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  type ProviderInstanceEntry,
  isProviderInstancePickerReady,
  providerInstanceEntriesFor,
} from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { failureMessage, modelCopy } from "./copy";
import { useCrewOperationLock, useCrewWriteGuard } from "./hooks";
import {
  markUnsupported,
  crewCapabilities,
  crewModel,
  crewSession,
  unsupportedCrew,
} from "./state";

import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";

export function CrewModelField({
  label,
  environmentId,
  entries,
  models,
  value,
  empty,
  onChange,
  classifier = false,
  disabled = false,
  cwd,
}: {
  label: string;
  environmentId: ScopedThreadRef["environmentId"];
  entries: readonly ProviderInstanceEntry[];
  models: ReturnType<typeof getCustomModelOptionsByInstance>;
  value: ModelSelection | null;
  empty?: string;
  onChange: (next: ModelSelection | null) => void;
  classifier?: boolean;
  disabled?: boolean;
  cwd?: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const selected = entries.find((entry) => entry.instanceId === value?.instanceId);
  const active = selected ?? entries[0];
  const available =
    value &&
    selected &&
    models
      .get(value.instanceId)
      ?.some((model) => model.slug === value.model && !model.isUnavailable);
  const placeholder = value
    ? available
      ? undefined
      : gt`Unavailable: ${{ model: value.model }}`
    : (empty ?? gt`Choose a model`);
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        {empty && value ? (
          <Button size="xs" variant="ghost" onClick={() => onChange(null)}>
            {empty}
          </Button>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {active ? (
          <ProviderModelPicker
            environmentId={environmentId}
            disabled={disabled}
            workspaceCwd={cwd ?? null}
            activeInstanceId={active.instanceId}
            model={value?.model ?? ""}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={models}
            triggerAriaLabel={label}
            {...(placeholder ? { triggerLabel: placeholder } : {})}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME + " max-w-full"}
            onInstanceModelChange={(instanceId, model) =>
              onChange(pickModelSelection(value, instanceId, model))
            }
          />
        ) : (
          <span className="text-xs text-muted-foreground">
            {value ? placeholder : m(modelCopy.empty)}
          </span>
        )}
        {value && selected && available ? (
          <TraitsPicker
            disabled={disabled}
            provider={selected.driverKind}
            instanceId={selected.instanceId}
            models={selected.models}
            model={value.model}
            modelOptions={value.options ?? []}
            allowPromptInjectedEffort={!classifier}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              onChange(createModelSelection(value.instanceId, value.model, options))
            }
          />
        ) : null}
      </div>
    </div>
  );
}

export function CrewModelPicker({
  threadRef,
  member,
  projectId,
  cwd,
  coordinator,
  eligible,
}: {
  threadRef: ScopedThreadRef;
  member: CrewMember;
  projectId: ProjectId;
  cwd: string | null;
  coordinator: ModelSelection | undefined;
  eligible: boolean;
}) {
  const { environmentId } = threadRef;
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const session = useAtomValue(crewSession(environmentId));
  const modelCompatible = !useAtomValue(crewCapabilities(environmentId)).modelUnsupported;
  const permission = crewModel.permissionAtom(environmentId);
  const allowed = useAtomValue(permission);
  const canWriteNow = useCrewWriteGuard(environmentId);
  const switchModel = useAtomCommand(crewModel, { reportFailure: false });
  const lock = useCrewOperationLock();
  const [pending, setPending] = useState(false);
  const [pick, setPick] = useState<ModelSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settings = useEnvironmentSettings(environmentId);
  const providersByEnv = useEnvironmentProviders();
  const providersLoaded = providersByEnv.has(environmentId);
  const visible =
    eligible &&
    coordinator !== undefined &&
    providersLoaded &&
    allowed &&
    modelCompatible &&
    member.childThreadId !== null &&
    (member.status === "waiting" || member.status === "stopped");
  const current: ModelSelection = {
    instanceId: member.providerInstanceId,
    model: member.model,
    options: member.options,
  };

  const providers = visible
    ? resolveProvidersForCwd(providersByEnv.get(environmentId) ?? [], cwd)
    : [];
  const entries = providerInstanceEntriesFor(providers, settings, projectId).filter(
    isProviderInstancePickerReady,
  );
  const models = getCustomModelOptionsByInstance(settings, providers);
  const canApply =
    pick !== null &&
    !modelSelectionsEqual(current, pick) &&
    entries.some((entry) => entry.instanceId === pick.instanceId) &&
    models.get(pick.instanceId)?.some((model) => model.slug === pick.model && !model.isUnavailable);
  async function apply() {
    if (!visible || !canApply || !pick || !canWriteNow(permission) || !lock.acquire()) return;
    setPending(true);
    setError(null);
    const result = await switchModel({
      environmentId,
      input: {
        crewId: member.crewId,
        memberName: member.name,
        target: {
          role: member.role,
          providerInstanceId: pick.instanceId,
          model: pick.model,
          options: pick.options ?? [],
        },
      },
    });
    lock.release();
    setPending(false);
    if (result._tag === "Success") {
      setPick(null);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    if (unsupportedCrew(result.cause, CREW_WS_METHODS.model)) {
      markUnsupported(registry, environmentId, session, "modelUnsupported");
    } else {
      setError(m(failureMessage(result.cause, CREW_WS_METHODS.model)));
    }
  }

  return (
    <>
      {visible ? (
        <div className="flex flex-wrap items-center gap-2">
          <CrewModelField
            label={m(modelCopy.pick)}
            environmentId={environmentId}
            cwd={cwd}
            entries={entries}
            models={models}
            value={pick ?? current}
            disabled={pending}
            onChange={(next) => {
              setError(null);
              setPick(next);
            }}
          />
          <Button
            size="sm-touch"
            variant="outline"
            onClick={() => void apply()}
            disabled={pending || !canApply}
          >
            <T>Switch model</T>
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
