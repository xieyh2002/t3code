import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useAtomValue } from "@effect/atom-react";
import {
  CREW_WS_METHODS,
  type ScopedThreadRef,
  type CrewMember,
  type CrewMcpMemberSpec,
  type CrewRolePreset,
  type CrewSnapshot,
  type CrewWorkspaceMode,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useMessages } from "gt-react";
import { useId, useState } from "react";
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
import { useCrewWriteGuard, useCrewOperationLock } from "./hooks";
import { crewAdd, unsupportedCrew } from "./state";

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
  CrewRolePreset,
  {
    label: string;
    role: string;
    provider: string;
    model: string;
    options: object;
    workspace: CrewWorkspaceMode;
  }
>;

export interface MemberFields {
  readonly preset: CrewRolePreset;
  readonly name: string;
  readonly task: string;
}

export function defaultMemberFields(
  preset: CrewRolePreset,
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

export function toMemberSpec(fields: MemberFields): CrewMcpMemberSpec {
  return {
    preset: fields.preset,
    name: fields.name,
    task: fields.task.trim(),
    workspace: presets[fields.preset].workspace,
  };
}

export function usePresetAvailability(threadRef: ScopedThreadRef) {
  const routing = useEnvironmentSettings(
    threadRef.environmentId,
    (settings) => settings.crewRouting,
  );
  const providers = useEnvironmentProviders().get(threadRef.environmentId);
  return (id: CrewRolePreset) => {
    if (routing) return null;
    const preset = presets[id];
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

export function CrewMemberFields({
  threadRef,
  fields,
  taken,
  disabled,
  onChange,
}: {
  threadRef: ScopedThreadRef;
  fields: MemberFields;
  taken: ReadonlySet<string>;
  disabled: boolean;
  onChange: (fields: MemberFields) => void;
}) {
  const m = useMessages();
  const id = useId();
  const preset = presets[fields.preset];
  const routing = useEnvironmentSettings(
    threadRef.environmentId,
    (settings) => settings.crewRouting,
  );
  const error = nameError(fields.name, taken);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="min-w-0 space-y-1 text-xs text-muted-foreground">
        {routing ? (
          <p>
            {routing.rules.length ? (
              <T>Model selected by task intent</T>
            ) : (
              routing.defaultModel.model
            )}
          </p>
        ) : (
          <>
            <p>
              {preset.role} · {preset.provider} ·{" "}
              <span className="wrap-anywhere">{preset.model}</span>
            </p>
            <p className="wrap-anywhere">
              {Object.entries(preset.options)
                .map(([key, value]) => `${key}=${value}`)
                .join(" · ")}
            </p>
          </>
        )}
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

export function CrewAddMemberDialog({
  threadRef,
  snapshot,
  online,
  compatible,
  onUnsupported,
}: {
  threadRef: ScopedThreadRef;
  snapshot: CrewSnapshot;
  online: boolean;
  compatible: boolean;
  onUnsupported: () => void;
}) {
  const m = useMessages();
  const permission = crewAdd.permissionAtom(threadRef.environmentId);
  const allowed = useAtomValue(permission);
  const taken = memberNames(snapshot.members);
  const full =
    snapshot.members.filter((member) => member.status !== "killed").length >=
    snapshot.crew.budget.maxMembers;
  const canAdd = allowed && online && compatible && !full && snapshot.crew.status === "active";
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

export function memberNames(members: readonly CrewMember[]) {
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
  snapshot: CrewSnapshot;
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
  const lock = useCrewOperationLock();
  const canWriteNow = useCrewWriteGuard(threadRef.environmentId);
  const availability = usePresetAvailability(threadRef);
  const add = useAtomCommand(crewAdd, { reportFailure: false });
  const disabledReason = availability(fields.preset);
  const presetItems = (Object.keys(presets) as CrewRolePreset[]).map((value) => ({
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
      !canWriteNow(crewAdd.permissionAtom(threadRef.environmentId)) ||
      !lock.acquire()
    )
      return;
    setBusy(true);
    setError(null);
    const result = await add({
      environmentId: threadRef.environmentId,
      input: { crewId: snapshot.crew.id, members: [toMemberSpec(fields)] },
    });
    setBusy(false);
    lock.release();
    if (result._tag === "Success") {
      setSent(true);
      onClose();
    } else if (!isAtomCommandInterrupted(result)) {
      setError(m(failureMessage(result.cause)));
      if (unsupportedCrew(result.cause, CREW_WS_METHODS.add)) onUnsupported();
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
            <CrewMemberFields
              threadRef={threadRef}
              fields={fields}
              taken={taken}
              disabled={busy}
              onChange={setFields}
            />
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
