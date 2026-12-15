import { useAtomValue } from "@effect/atom-react";
import {
  SWARM_WS_METHODS,
  type ScopedThreadRef,
  type SwarmMember,
  type SwarmMcpMemberSpec,
  type SwarmRolePreset,
  type SwarmSnapshot,
  type SwarmWorkspaceMode,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useMessages } from "gt-react";
import { useId, useState } from "react";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { failureCopy, failureMessage, readCopy, workspaceCopy } from "./copy";
import { useSwarmWriteGuard, useSwarmOperationLock } from "./hooks";
import { swarmAdd, unsupportedSwarm } from "./state";

const codexOptions = (reasoningEffort: string) => ({ reasoningEffort, serviceTier: "priority" });
const opencodeOptions = { variant: "high" };
export const presets = {
  "ui-design": {
    label: msg("Visual design"),
    role: "design",
    provider: "codex",
    model: "gpt-6.3-astra",
    options: codexOptions("medium"),
    workspace: "inherit",
  },
  frontend: {
    label: msg("Frontend implementation"),
    role: "implementation",
    provider: "codex",
    model: "gpt-6.2-sol",
    options: codexOptions("high"),
    workspace: "worktree",
  },
  backend: {
    label: msg("Backend implementation"),
    role: "implementation",
    provider: "opencode",
    model: "magpie/group/deepseek-v4.1-flash",
    options: opencodeOptions,
    workspace: "worktree",
  },
  docs: {
    label: msg("Documentation"),
    role: "design",
    provider: "opencode",
    model: "magpie/workbuddy/glm-5.4",
    options: opencodeOptions,
    workspace: "inherit",
  },
  summary: {
    label: msg("Summarization"),
    role: "research",
    provider: "opencode",
    model: "magpie/workbuddy/minimax-m4",
    options: opencodeOptions,
    workspace: "inherit",
  },
  escalation: {
    label: msg("Escalation"),
    role: "general",
    provider: "codex",
    model: "gpt-6.3-astra",
    options: codexOptions("low"),
    workspace: "worktree",
  },
} as const satisfies Record<
  SwarmRolePreset,
  {
    label: string;
    role: string;
    provider: string;
    model: string;
    options: object;
    workspace: SwarmWorkspaceMode;
  }
>;

export interface MemberFields {
  readonly preset: SwarmRolePreset;
  readonly name: string;
  readonly task: string;
}

export function defaultMemberFields(
  preset: SwarmRolePreset,
  taken: ReadonlySet<string>,
): MemberFields {
  let name: string = preset;
  for (let suffix = 2; taken.has(name); suffix++) name = `${preset}-${suffix}`;
  return { preset, name, task: "" };
}

export function nameError(name: string, taken: ReadonlySet<string>) {
  if (!name) return readCopy.required;
  if (!/^[a-z0-9][a-z0-9_-]{0,23}$/.test(name)) {
    return msg(
      "Use 1 to 24 lowercase letters, digits, underscores, or hyphens. Start with a letter or digit.",
    );
  }
  if (name === "all" || name === "coordinator" || name.startsWith("coordinator-"))
    return msg("This name is reserved.");
  return taken.has(name) ? failureCopy.name_taken : null;
}

export function toMemberSpec(fields: MemberFields): SwarmMcpMemberSpec {
  return {
    preset: fields.preset,
    name: fields.name,
    task: fields.task.trim(),
    workspace: presets[fields.preset].workspace,
  };
}

export function usePresetAvailability(threadRef: ScopedThreadRef) {
  const coordinator = useQuietThreadShell(threadRef);
  const providers = useEnvironmentProviders().get(threadRef.environmentId);
  return (id: SwarmRolePreset) => {
    const preset = presets[id];
    if (
      coordinator?.modelSelection.instanceId === preset.provider &&
      coordinator.modelSelection.model === preset.model
    ) {
      return failureCopy.forbidden_model;
    }
    const provider = providers?.find((entry) => entry.instanceId === preset.provider);
    if (
      provider?.availability === "unavailable" ||
      provider?.status === "disabled" ||
      (provider === undefined && providers !== undefined && providers.length > 0)
    )
      return failureCopy.not_available;
    return null;
  };
}

export function SwarmMemberFields({
  fields,
  taken,
  disabled,
  onChange,
}: {
  fields: MemberFields;
  taken: ReadonlySet<string>;
  disabled: boolean;
  onChange: (fields: MemberFields) => void;
}) {
  const m = useMessages();
  const id = useId();
  const preset = presets[fields.preset];
  const error = nameError(fields.name, taken);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="min-w-0 space-y-1 text-xs text-muted-foreground">
        <p>
          {preset.role} · {preset.provider} · <span className="wrap-anywhere">{preset.model}</span>
        </p>
        <p className="wrap-anywhere">
          {Object.entries(preset.options)
            .map(([key, value]) => `${key}=${value}`)
            .join(" · ")}
        </p>
        <p>{m(workspaceCopy[preset.workspace])}</p>
      </div>
      <Label htmlFor={`${id}-name`}>
        <T>Member name</T>
      </Label>
      <Input
        id={`${id}-name`}
        size="sm"
        required
        aria-invalid={error !== null}
        aria-describedby={error ? `${id}-error` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={fields.name}
        disabled={disabled}
        onChange={(event) => onChange({ ...fields, name: event.currentTarget.value })}
      />
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {m(error)}
        </p>
      ) : null}
      <Label htmlFor={`${id}-task`}>
        <T>Task</T>
      </Label>
      <Textarea
        id={`${id}-task`}
        size="sm"
        rows={2}
        required
        disabled={disabled}
        value={fields.task}
        onChange={(event) => onChange({ ...fields, task: event.currentTarget.value })}
      />
    </div>
  );
}

export function SwarmAddMemberDialog({
  threadRef,
  snapshot,
  online,
  compatible,
  onUnsupported,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
  compatible: boolean;
  onUnsupported: () => void;
}) {
  const m = useMessages();
  const permission = swarmAdd.permissionAtom(threadRef.environmentId);
  const allowed = useAtomValue(permission);
  const taken = memberNames(snapshot.members);
  const full =
    snapshot.members.filter((member) => member.status !== "killed").length >=
    snapshot.swarm.budget.maxMembers;
  const canAdd = allowed && online && compatible && !full && snapshot.swarm.status === "active";
  const [open, setOpen] = useState(false);
  return (
    <div className="grid justify-items-start gap-1">
      <Dialog open={open && allowed} onOpenChange={setOpen}>
        <DialogTrigger render={<Button size="sm-touch" disabled={!canAdd} />}>
          <T>Add member</T>
        </DialogTrigger>
        {open && allowed ? (
          <AddForm
            threadRef={threadRef}
            snapshot={snapshot}
            taken={taken}
            canAdd={canAdd}
            onClose={() => setOpen(false)}
            onUnsupported={onUnsupported}
          />
        ) : null}
      </Dialog>
      {!compatible ? <p className="text-xs text-muted-foreground">{m(readCopy.noAdd)}</p> : null}
      {full ? <p className="text-xs text-muted-foreground">{m(readCopy.limit)}</p> : null}
    </div>
  );
}

export function memberNames(members: readonly SwarmMember[]) {
  return new Set(members.map((member) => member.name));
}

function AddForm({
  threadRef,
  snapshot,
  taken,
  canAdd,
  onClose,
  onUnsupported,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  taken: ReadonlySet<string>;
  canAdd: boolean;
  onClose: () => void;
  onUnsupported: () => void;
}) {
  const m = useMessages();
  const id = useId();
  const [fields, setFields] = useState(() => defaultMemberFields("frontend", taken));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const lock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(threadRef.environmentId);
  const availability = usePresetAvailability(threadRef);
  const add = useAtomCommand(swarmAdd, { reportFailure: false });
  const disabledReason = availability(fields.preset);
  const presetItems = (Object.keys(presets) as SwarmRolePreset[]).map((value) => ({
    value,
    label: m(presets[value].label),
  }));

  async function submit() {
    if (
      !canAdd ||
      sent ||
      disabledReason ||
      !fields.task.trim() ||
      nameError(fields.name, taken) ||
      !canWriteNow(swarmAdd.permissionAtom(threadRef.environmentId)) ||
      !lock.acquire()
    )
      return;
    setBusy(true);
    setError(null);
    const result = await add({
      environmentId: threadRef.environmentId,
      input: { swarmId: snapshot.swarm.id, members: [toMemberSpec(fields)] },
    });
    setBusy(false);
    lock.release();
    if (result._tag === "Success") {
      setSent(true);
      onClose();
    } else if (!isAtomCommandInterrupted(result)) {
      setError(m(failureMessage(result.cause)));
      if (unsupportedSwarm(result.cause, SWARM_WS_METHODS.add)) onUnsupported();
    }
  }

  return (
    <DialogPopup>
      <DialogHeader>
        <DialogTitle>
          <T>Add member</T>
        </DialogTitle>
        <DialogDescription>
          <T>Role preset</T>
        </DialogDescription>
      </DialogHeader>
      <form
        className="min-h-0 overflow-auto"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <DialogPanel>
          <div className="grid gap-3">
            <Label htmlFor={id}>
              <T>Role preset</T>
            </Label>
            <Select
              items={presetItems}
              value={fields.preset}
              disabled={busy}
              onValueChange={(preset) => {
                if (!preset) return;
                const defaultFields = defaultMemberFields(preset, taken);
                const oldDefault = defaultMemberFields(fields.preset, taken);
                setFields({
                  ...fields,
                  preset,
                  name: fields.name === oldDefault.name ? defaultFields.name : fields.name,
                });
                setError(null);
              }}
            >
              <SelectTrigger id={id} size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {presetItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {disabledReason ? (
              <p className="text-xs text-muted-foreground">{m(disabledReason)}</p>
            ) : null}
            <SwarmMemberFields fields={fields} taken={taken} disabled={busy} onChange={setFields} />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button size="sm" variant="ghost" />}>
            {m(readCopy.cancel)}
          </DialogClose>
          <Button
            type="submit"
            size="sm"
            disabled={
              !canAdd ||
              busy ||
              sent ||
              disabledReason !== null ||
              !fields.task.trim() ||
              nameError(fields.name, taken) !== null
            }
          >
            {busy ? <T>Adding members…</T> : <T>Add member</T>}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
