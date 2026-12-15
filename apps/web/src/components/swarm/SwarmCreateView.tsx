import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type ScopedThreadRef,
  type Swarm,
  type SwarmRolePreset,
  type SwarmSnapshot,
  SWARM_WS_METHODS,
} from "@t3tools/contracts";
import { executeAtomQuery, isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useMessages, Var } from "gt-react";
import * as Cause from "effect/Cause";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  NumberField,
  NumberFieldGroup,
  NumberFieldInput,
  NumberFieldDecrement,
  NumberFieldIncrement,
} from "../ui/number-field";
import { Textarea } from "../ui/textarea";
import { preferSwarm } from "./viewState";
import { failureMessage, readCopy, statusCopy } from "./copy";
import { useSwarmWriteGuard, useSwarmOperationLock, useSwarmRefresh } from "./hooks";
import {
  defaultMemberFields,
  memberNames,
  nameError,
  presets,
  SwarmMemberFields,
  toMemberSpec,
  usePresetAvailability,
  type MemberFields,
} from "./SwarmAddMemberDialog";
import {
  swarmAdd,
  swarmCreate,
  swarmFailureCode,
  swarmGet,
  swarmList,
  swarmLive,
  swarmOverview,
  unsupportedSwarm,
} from "./state";

const stages = {
  create: msg("Creating…"),
  goal: msg("Saving goal…"),
  members: msg("Adding members…"),
} as const;

function CreationSubscription({ threadRef, swarm }: { threadRef: ScopedThreadRef; swarm: Swarm }) {
  useAtomValue(swarmLive(threadRef, swarm.id));
  return null;
}

export function SwarmCreateView({
  threadRef,
  existing,
  current,
  onEdit,
  online,
  compatible,
  onUnsupported,
  onDone,
  onCancel,
}: {
  threadRef: ScopedThreadRef;
  existing: readonly Swarm[];
  current: Swarm | undefined;
  onEdit: () => void;
  online: boolean;
  compatible: boolean;
  onUnsupported: () => void;
  onDone: (swarm: Swarm) => void;
  onCancel: (swarm?: Swarm) => void;
}) {
  const { environmentId, threadId } = threadRef;
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const id = useId();
  const lock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const mounted = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort this form's pending network commands when its thread view unmounts
  useLayoutEffect(() => {
    const controller = new AbortController();
    mounted.current = controller;
    return () => controller.abort();
  }, []);
  const refresh = useSwarmRefresh(threadRef);
  const createPermission = swarmCreate.permissionAtom(environmentId);
  const overviewPermission = swarmOverview.permissionAtom(environmentId);
  const addPermission = swarmAdd.permissionAtom(environmentId);
  const canCreate = useAtomValue(createPermission);
  const canOverview = useAtomValue(overviewPermission);
  const canAdd = useAtomValue(addPermission);
  const create = useAtomCommand(swarmCreate, { reportFailure: false });
  const writeGoal = useAtomCommand(swarmOverview, { reportFailure: false });
  const add = useAtomCommand(swarmAdd, { reportFailure: false });
  const routeUnavailable = usePresetAvailability(threadRef);
  const [before] = useState(() => new Set(existing.map((swarm) => swarm.id)));
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [turns, setTurns] = useState<number | null>(40);
  const [members, setMembers] = useState<readonly MemberFields[]>([]);
  const [stage, setStage] = useState<keyof typeof stages | null>(null);
  const [created, setCreated] = useState<SwarmSnapshot | null>(null);
  const [goalSaved, setGoalSaved] = useState(false);
  const [candidate, setCandidate] = useState<SwarmSnapshot | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);

  const turnsValid = turns !== null && Number.isInteger(turns) && turns >= 1 && turns <= 500;
  const validMembers = members.every(
    (fields) =>
      fields.task.trim() &&
      !routeUnavailable(fields.preset) &&
      !nameError(
        fields.name,
        new Set([
          ...memberNames(created?.members ?? []),
          ...members.filter((other) => other !== fields).map((other) => other.name),
        ]),
      ),
  );
  const valid =
    title.trim() &&
    goal.trim() &&
    turnsValid &&
    validMembers &&
    (created !== null || canCreate) &&
    (goalSaved || canOverview) &&
    (members.length === 0 || (canAdd && compatible));

  async function perform(signal: AbortSignal, confirmed: SwarmSnapshot | null) {
    let snapshot = created ?? confirmed;
    if (confirmed) {
      setCreated(confirmed);
      preferSwarm(threadRef, confirmed.swarm, registry);
      setCandidate(null);
      setUncertain(false);
    }
    const target = { environmentId, input: { parentThreadId: threadId } };
    if (snapshot === null && uncertain) {
      setStage("create");
      const list = await executeAtomQuery(registry, swarmList(target), {
        refresh: true,
        signal,
        reportFailure: false,
      });
      if (signal.aborted) return;
      if (list._tag === "Failure") {
        setError(m(readCopy.uncertain));
        return;
      }
      const fresh = list.value.find(
        (swarm) =>
          !before.has(swarm.id) && (swarm.status === "active" || swarm.status === "paused"),
      );
      if (fresh !== undefined) {
        const found = await executeAtomQuery(
          registry,
          swarmGet({ environmentId, input: { swarmId: fresh.id } }),
          { refresh: true, signal, reportFailure: false },
        );
        if (signal.aborted) return;
        if (found._tag === "Failure") {
          setError(m(readCopy.uncertain));
          return;
        }
        setCandidate(found.value);
      } else {
        setUncertain(false);
      }
      return;
    }

    if (snapshot === null) {
      if (
        turns === null ||
        !canWriteNow(createPermission) ||
        !canWriteNow(overviewPermission) ||
        (members.length > 0 && !canWriteNow(addPermission))
      )
        return;
      setStage("create");
      const result = await create(
        {
          environmentId,
          input: { parentThreadId: threadId, title: title.trim(), budget: { maxTurns: turns } },
        },
        { signal },
      );
      if (signal.aborted) return;
      if (result._tag === "Failure") {
        if (swarmFailureCode(Cause.squash(result.cause)) === undefined) {
          setUncertain(true);
          setError(m(readCopy.uncertain));
        } else if (!isAtomCommandInterrupted(result)) {
          setError(m(failureMessage(result.cause)));
        }
        return;
      }
      snapshot = result.value;
      preferSwarm(threadRef, snapshot.swarm, registry);
      setCreated(snapshot);
      refresh();
    } else {
      setStage(goalSaved ? "members" : "goal");
      const result = await executeAtomQuery(
        registry,
        swarmGet({ environmentId, input: { swarmId: snapshot.swarm.id } }),
        { refresh: true, signal, reportFailure: false },
      );
      if (signal.aborted) return;
      if (result._tag === "Failure") {
        setError(m(readCopy.uncertain));
        return;
      }
      snapshot = result.value;
      setCreated(snapshot);
    }

    const swarmId = snapshot.swarm.id;
    if (!goalSaved && snapshot.overview.goalMarkdown !== goal.trim()) {
      if (snapshot.overview.goalMarkdown !== "" && snapshot.overview.goalMarkdown !== conflict) {
        setConflict(snapshot.overview.goalMarkdown);
        setError(m(msg("The goal changed on another device. Review it first.")));
        return;
      }
      if (!canWriteNow(overviewPermission)) return;
      setStage("goal");
      const updated = await writeGoal(
        { environmentId, input: { swarmId, goalMarkdown: goal.trim() } },
        { signal },
      );
      if (signal.aborted) return;
      if (updated._tag === "Failure") {
        if (!isAtomCommandInterrupted(updated)) setError(m(failureMessage(updated.cause)));
        return;
      }
    }
    setGoalSaved(true);
    let pending = members;
    for (const fields of members) {
      const present = snapshot.members.find((member) => member.name === fields.name);
      if (present !== undefined && present.preset !== fields.preset) {
        setError(m(msg("This name is taken.")));
        return;
      }
      if (present === undefined) {
        if (!compatible || !canWriteNow(addPermission)) return;
        setStage("members");
        const result = await add(
          { environmentId, input: { swarmId, members: [toMemberSpec(fields)] } },
          { signal },
        );
        if (signal.aborted) return;
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) setError(m(failureMessage(result.cause)));
          if (unsupportedSwarm(result.cause, SWARM_WS_METHODS.add)) onUnsupported();
          return;
        }
        snapshot = { ...snapshot, members: [...snapshot.members, ...result.value.members] };
        setCreated(snapshot);
      }
      pending = pending.filter((entry) => entry !== fields);
      setMembers(pending);
    }
    onDone(snapshot.swarm);
  }

  async function submit(confirmed: SwarmSnapshot | null = null) {
    if (candidate !== confirmed || (confirmed && !valid)) return;
    const signal = mounted.current?.signal;
    if (!signal || !online || (!valid && !uncertain) || !lock.acquire()) return;
    setError(null);
    await perform(signal, confirmed);
    lock.release();
    if (!signal.aborted) setStage(null);
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 scrollbar-gutter-both">
      {created && current ? <CreationSubscription threadRef={threadRef} swarm={current} /> : null}
      <form
        onChangeCapture={onEdit}
        className="mx-auto grid max-w-[520px] gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">{m(readCopy.initialize)}</h2>
          {!created && !uncertain && stage === null ? (
            <Button type="button" size="sm" variant="ghost" disabled={!online} onClick={refresh}>
              {m(readCopy.refresh)}
            </Button>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-title`}>
            <T>Title</T>
          </Label>
          <Input
            id={`${id}-title`}
            required
            value={title}
            disabled={stage !== null || created !== null || uncertain}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-goal`}>
            <T>Goal (Markdown)</T>
          </Label>
          <Textarea
            id={`${id}-goal`}
            required
            rows={3}
            value={goal}
            disabled={stage !== null || goalSaved || uncertain}
            onChange={(event) => setGoal(event.currentTarget.value)}
          />
          {conflict !== null && !goalSaved ? (
            <pre className="max-h-36 overflow-auto rounded-md border border-border p-2 whitespace-pre-wrap text-xs wrap-anywhere">
              {conflict}
            </pre>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-turns`}>
            <T>Turn budget</T>
          </Label>
          <div className="max-w-40">
            <NumberField
              id={`${id}-turns`}
              min={1}
              max={500}
              step={1}
              size="sm"
              value={turns}
              disabled={stage !== null || created !== null || uncertain}
              onValueChange={(value) => {
                onEdit();
                setTurns(value);
              }}
            >
              <NumberFieldGroup>
                <NumberFieldDecrement />
                <NumberFieldInput aria-invalid={!turnsValid} />
                <NumberFieldIncrement />
              </NumberFieldGroup>
            </NumberField>
          </div>
          {!turnsValid ? (
            <p className="text-xs text-destructive">
              <T>Enter an integer from 1 to 500.</T>
            </p>
          ) : null}
        </div>
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 text-sm font-medium">
            <T>Initial members (optional)</T>
          </legend>
          {!compatible ? (
            <p className="text-xs text-muted-foreground">{m(readCopy.noAdd)}</p>
          ) : null}
          {(Object.keys(presets) as SwarmRolePreset[]).map((preset) => {
            const member = members.find((entry) => entry.preset === preset);
            const taken = new Set([
              ...memberNames(created?.members ?? []),
              ...members.filter((entry) => entry.preset !== preset).map((entry) => entry.name),
            ]);
            const availability = routeUnavailable(preset);
            const saved =
              created?.members.some((entry) => entry.preset === preset) && member === undefined;
            const disabled =
              stage !== null ||
              uncertain ||
              saved ||
              (member === undefined && (!canAdd || !compatible || availability !== null));
            return (
              <div key={preset} className="grid min-w-0 gap-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-${preset}`}
                    checked={member !== undefined || saved === true}
                    disabled={disabled}
                    onCheckedChange={(checked) => {
                      onEdit();
                      setMembers((entries) =>
                        checked
                          ? [...entries, defaultMemberFields(preset, taken)]
                          : entries.filter((entry) => entry.preset !== preset),
                      );
                    }}
                  />
                  <Label htmlFor={`${id}-${preset}`}>{m(presets[preset].label)}</Label>
                </div>
                {availability ? (
                  <p className="ml-6 text-xs text-muted-foreground">{m(availability)}</p>
                ) : null}
                {member ? (
                  <div className="mb-2 ml-6">
                    <SwarmMemberFields
                      fields={member}
                      disabled={stage !== null || uncertain}
                      taken={taken}
                      onChange={(next) => {
                        setMembers((entries) =>
                          entries.map((entry) => (entry.preset === preset ? next : entry)),
                        );
                      }}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </fieldset>
        {error ? (
          <div role="alert" className="space-y-1 text-xs text-destructive">
            {created ? (
              <p>
                {goalSaved ? (
                  <T>Some members were not added. Check the roster.</T>
                ) : (
                  <T>Swarm created. The goal was not saved.</T>
                )}
              </p>
            ) : null}
            <p>
              <Var>{error}</Var>
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {candidate ? (
            <>
              <p role="status" className="w-full text-sm wrap-anywhere">
                {candidate.swarm.title} · {m(statusCopy[candidate.swarm.status])}
              </p>
              <Button
                type="button"
                size="sm-multiline"
                variant="outline"
                onClick={() => {
                  preferSwarm(threadRef, candidate.swarm, registry);
                  onCancel(candidate.swarm);
                }}
              >
                <T>Open existing Swarm</T>
              </Button>
              <Button
                type="button"
                size="sm-multiline"
                disabled={!online || !valid || stage !== null}
                onClick={() => void submit(candidate)}
              >
                <T>I created this Swarm. Apply my goal and members.</T>
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              size="sm-touch"
              disabled={!online || stage !== null || (!valid && !uncertain)}
            >
              {stage !== null ? (
                m(stages[stage])
              ) : uncertain ? (
                m(readCopy.refresh)
              ) : created === null ? (
                m(readCopy.initialize)
              ) : goalSaved ? (
                <T>Retry adding remaining members</T>
              ) : (
                <T>Retry saving goal</T>
              )}
            </Button>
          )}
          <Button
            size="sm-touch"
            variant="ghost"
            disabled={stage !== null}
            onClick={() => onCancel(created?.swarm)}
          >
            {m(readCopy.cancel)}
          </Button>
        </div>
      </form>
    </div>
  );
}
