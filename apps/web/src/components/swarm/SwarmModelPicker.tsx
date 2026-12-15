import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  SWARM_WS_METHODS,
  type ModelSelection,
  type ProjectId,
  type ProviderOptionSelection,
  type ScopedThreadRef,
  type SwarmMember,
  type SwarmMcpTarget,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { T, useMessages } from "gt-react";
import { useContext, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getAppModelOptionsForInstance } from "~/modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { failureMessage, modelCopy } from "./copy";
import { useSwarmOperationLock, useSwarmWriteGuard } from "./hooks";
import {
  markUnsupported,
  swarmCapabilities,
  swarmModel,
  swarmSession,
  unsupportedSwarm,
} from "./state";

const openCodeModels = new Set([
  "magpie/group/deepseek-v4.1-flash",
  "magpie/workbuddy/glm-5.4",
  "magpie/workbuddy/minimax-m4",
]);

function swarmModelOptions(
  provider: string,
  model: string,
): readonly (readonly ProviderOptionSelection[])[] {
  if (provider === "opencode" && openCodeModels.has(model)) {
    return [[{ id: "variant", value: "high" }]];
  }
  if (provider !== "codex") return [];
  const efforts =
    model === "gpt-6.3-astra" ? ["medium", "low"] : model === "gpt-6.2-sol" ? ["high"] : [];
  return efforts.map((value) => [
    { id: "reasoningEffort", value },
    { id: "serviceTier", value: "priority" },
  ]);
}

export function SwarmModelPicker({
  threadRef,
  member,
  projectId,
  cwd,
  coordinator,
  eligible,
}: {
  threadRef: ScopedThreadRef;
  member: SwarmMember;
  projectId: ProjectId;
  cwd: string | null;
  coordinator: ModelSelection | undefined;
  eligible: boolean;
}) {
  const { environmentId } = threadRef;
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const session = useAtomValue(swarmSession(environmentId));
  const modelCompatible = !useAtomValue(swarmCapabilities(environmentId)).modelUnsupported;
  const permission = swarmModel.permissionAtom(environmentId);
  const allowed = useAtomValue(permission);
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const switchModel = useAtomCommand(swarmModel, { reportFailure: false });
  const lock = useSwarmOperationLock();
  const [pending, setPending] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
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

  const choices = visible
    ? providerInstanceEntriesFor(
        resolveProvidersForCwd(providersByEnv.get(environmentId) ?? [], cwd),
        settings,
        projectId,
      )
        .filter(
          (entry) =>
            (entry.instanceId === "codex" || entry.instanceId === "opencode") &&
            entry.driverKind === String(entry.instanceId) &&
            isProviderInstancePickerReady(entry),
        )
        .flatMap((entry) =>
          getAppModelOptionsForInstance(settings, entry).flatMap((model) => {
            if (
              model.isUnavailable ||
              (entry.instanceId === coordinator.instanceId && model.slug === coordinator.model)
            )
              return [];
            return swarmModelOptions(entry.instanceId, model.slug).flatMap((options) => {
              const selection = { instanceId: entry.instanceId, model: model.slug, options };
              if (modelSelectionsEqual(current, selection)) return [];
              const target: SwarmMcpTarget = {
                role: member.role,
                providerInstanceId: entry.instanceId,
                model: model.slug,
                options,
              };
              return [
                {
                  id: JSON.stringify(selection),
                  label: [entry.displayName, model.name, ...options.map(({ value }) => value)].join(
                    " · ",
                  ),
                  target,
                },
              ];
            });
          }),
        )
    : [];
  const selected = choices.find((choice) => choice.id === pick);

  async function apply() {
    if (!visible || selected === undefined || !canWriteNow(permission) || !lock.acquire()) return;
    setPending(true);
    setError(null);
    setPick(null);
    const result = await switchModel({
      environmentId,
      input: { swarmId: member.swarmId, memberName: member.name, target: selected.target },
    });
    lock.release();
    setPending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    if (unsupportedSwarm(result.cause, SWARM_WS_METHODS.model)) {
      markUnsupported(registry, environmentId, session, "modelUnsupported");
    } else {
      setError(m(failureMessage(result.cause, SWARM_WS_METHODS.model)));
    }
  }

  return (
    <>
      {visible ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <Select
              items={choices.map(({ id, label }) => ({ value: id, label }))}
              value={selected?.id ?? null}
              onValueChange={setPick}
              disabled={pending || choices.length === 0}
            >
              <SelectTrigger aria-label={m(modelCopy.pick)} size="sm">
                <SelectValue
                  placeholder={m(choices.length === 0 ? modelCopy.empty : modelCopy.pick)}
                />
              </SelectTrigger>
              <SelectPopup>
                {choices.map(({ id, label }) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Button
            size="sm-touch"
            variant="outline"
            onClick={() => void apply()}
            disabled={pending || selected === undefined}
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
