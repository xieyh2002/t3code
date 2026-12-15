import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type ScopedThreadRef,
  type Swarm,
  type SwarmSnapshot,
  SWARM_WS_METHODS,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { OctagonAlertIcon, RefreshCwIcon } from "lucide-react";
import { useContext, useState } from "react";

import { useEnvironmentScope, useEnvironmentScopeDenied } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { failureMessage, haltCopy, readCopy, statusCopy } from "./copy";
import {
  useFreshSwarmSnapshot,
  useSwarmWriteGuard,
  useSwarmList,
  useSwarmOnline,
  useSwarmOperationLock,
} from "./hooks";
import { SwarmBoard } from "./SwarmBoard";
import { SwarmCreateView } from "./SwarmCreateView";
import { SwarmBudget, SwarmOverview } from "./SwarmOverview";
import { SwarmRoster } from "./SwarmRoster";
import { useViewActions, swarmViewKey, useSwarmViewState, type Section } from "./viewState";
import {
  swarmCapabilities,
  swarmSession,
  markUnsupported,
  snapshotToken,
  swarmCreate,
  swarmKill,
  swarmLive,
  swarmFailureCode,
  swarmOverview,
  swarmStop,
  unsupportedSwarm,
  workingCount,
} from "./state";

const sections = {
  overview: msg("Overview"),
  board: msg("Board"),
  roster: msg("Members"),
} as const;

export function SwarmTabBadge({ threadRef }: { threadRef: ScopedThreadRef }) {
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationReadScope);
  const flags = useAtomValue(swarmCapabilities(threadRef.environmentId));
  const session = useAtomValue(swarmSession(threadRef.environmentId));
  return allowed && !session.removed && !flags.subscribeUnsupported ? (
    <ReadableSwarmBadge threadRef={threadRef} />
  ) : null;
}

function ReadableSwarmBadge({ threadRef }: { threadRef: ScopedThreadRef }) {
  const online = useSwarmOnline(threadRef.environmentId);
  const { current } = useSwarmList(threadRef);
  return current ? <WorkingBadge threadRef={threadRef} swarm={current} online={online} /> : null;
}

function WorkingBadge({
  threadRef,
  swarm,
  online,
}: {
  threadRef: ScopedThreadRef;
  swarm: Swarm;
  online: boolean;
}) {
  const gt = useGT();
  const atom = swarmLive(threadRef, swarm.id);
  const count = useAtomValue(atom, workingCount);
  const token = useAtomValue(atom, snapshotToken);
  const fresh = useFreshSwarmSnapshot(online, token);
  if (count === null || !fresh) return null;
  return (
    <span
      role="img"
      className="ms-1 shrink-0 rounded-sm bg-muted px-1 text-2xs leading-tight text-muted-foreground tabular-nums"
      aria-label={gt`Working: ${{ count }}`}
    >
      {count}
    </span>
  );
}

export default function SwarmPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const canRead = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationReadScope);
  const denied = useEnvironmentScopeDenied(threadRef.environmentId, AuthOrchestrationReadScope);
  const flags = useAtomValue(swarmCapabilities(threadRef.environmentId));
  const session = useAtomValue(swarmSession(threadRef.environmentId));
  if (!canRead || session.removed) {
    return (
      <p role="status" className="p-3 text-sm text-muted-foreground">
        {m(denied ? readCopy.denied : readCopy.loading)}
      </p>
    );
  }
  if (flags.subscribeUnsupported)
    return (
      <p role="status" className="p-3 text-sm text-muted-foreground">
        {m(readCopy.old)}
      </p>
    );
  return (
    <ReadableSwarmPanel
      key={JSON.stringify([threadRef.environmentId, threadRef.threadId])}
      threadRef={threadRef}
    />
  );
}

function ReadableSwarmPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const { environmentId } = threadRef;
  const online = useSwarmOnline(environmentId);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canCreate = useAtomValue(swarmCreate.permissionAtom(environmentId));
  const canWriteGoal = useAtomValue(swarmOverview.permissionAtom(environmentId));
  const { current: swarm, query, cause, unavailable } = useSwarmList(threadRef);
  const [mode, setMode] = useState<"default" | "create" | "closed">("default");
  const registry = useContext(RegistryContext);
  const session = useAtomValue(swarmSession(environmentId));
  const compatible = !useAtomValue(swarmCapabilities(environmentId)).addUnsupported;
  const showCreation = mode === "create" || (mode === "default" && !swarm && query.isSuccess);
  const onUnsupported = () => markUnsupported(registry, environmentId, session, "addUnsupported");
  function closeCreate() {
    setMode("closed");
  }

  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      {!online && (query.data !== null || !query.isPending) ? (
        <div className="px-3 pt-2">
          <Notice>{m(readCopy.offline)}</Notice>
        </div>
      ) : null}
      {!operate && online ? (
        <p className="px-3 pt-2 text-xs text-muted-foreground">{m(readCopy.readOnly)}</p>
      ) : null}
      {unavailable ? (
        <p role="status" className="p-3 text-sm text-muted-foreground">
          {m(readCopy.old)}
        </p>
      ) : showCreation && canCreate && canWriteGoal ? (
        <SwarmCreateView
          threadRef={threadRef}
          existing={query.data ?? []}
          current={swarm}
          onEdit={() => setMode("create")}
          online={online}
          compatible={compatible}
          onUnsupported={onUnsupported}
          onDone={closeCreate}
          onCancel={closeCreate}
        />
      ) : swarm ? (
        <LiveSwarmPanel
          key={swarm.id}
          threadRef={threadRef}
          swarm={swarm}
          online={online}
          compatible={compatible}
          onUnsupported={onUnsupported}
          refreshList={query.refresh}
          onCreate={canCreate && canWriteGoal ? () => setMode("create") : undefined}
        />
      ) : query.error !== null ? (
        <div className="grid justify-items-start gap-2 p-3 text-sm">
          <p role="alert">
            {cause && swarmFailureCode(Cause.squash(cause)) !== undefined
              ? m(failureMessage(cause))
              : m(readCopy.failed)}
          </p>
          <p className="text-xs text-muted-foreground">{query.error}</p>
          <Button size="sm" variant="outline" disabled={!online} onClick={query.refresh}>
            {m(readCopy.retry)}
          </Button>
        </div>
      ) : query.isSuccess ? (
        <div className="grid justify-items-start gap-2 p-3">
          <p className="text-sm text-muted-foreground">
            <T>No Swarm for this thread yet.</T>
          </p>
          <div className="flex flex-wrap gap-2">
            {canCreate && canWriteGoal ? (
              <Button size="sm" disabled={!online} onClick={() => setMode("create")}>
                {m(readCopy.initialize)}
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" disabled={!online} onClick={query.refresh}>
              {m(readCopy.refresh)}
            </Button>
          </div>
        </div>
      ) : (
        <p role="status" className="p-3 text-sm text-muted-foreground">
          {m(readCopy.loading)}
        </p>
      )}
    </div>
  );
}

function LiveSwarmPanel({
  threadRef,
  swarm,
  online,
  compatible,
  onUnsupported,
  refreshList,
  onCreate,
}: {
  threadRef: ScopedThreadRef;
  swarm: Swarm;
  online: boolean;
  compatible: boolean;
  onUnsupported: () => void;
  refreshList: () => void;
  onCreate: (() => void) | undefined;
}) {
  const m = useMessages();
  const live = swarmLive(threadRef, swarm.id);
  const result = useAtomValue(live);
  const refreshLive = useAtomRefresh(live);
  const [refreshing, setRefreshing] = useState<SwarmSnapshot | null>(null);
  const state = AsyncResult.getOrElse(result, () => null);
  const snapshot = state?.snapshot;
  const fresh = useFreshSwarmSnapshot(online, state?.snapshotToken ?? null);
  if (refreshing !== null && (result._tag === "Failure" || (snapshot && snapshot !== refreshing)))
    setRefreshing(null);
  const ready =
    fresh &&
    result._tag === "Success" &&
    !state?.defected &&
    !state?.desynced &&
    refreshing === null;

  function refresh() {
    if (snapshot) setRefreshing(snapshot);
    refreshList();
    refreshLive();
  }

  if (result._tag === "Failure" && unsupportedSwarm(result.cause, SWARM_WS_METHODS.subscribe)) {
    return (
      <p role="status" className="p-3 text-sm text-muted-foreground">
        {m(readCopy.old)}
      </p>
    );
  }
  if (!snapshot || !state) {
    const failed = result._tag === "Failure" || state?.defected === true;
    return (
      <div className="grid justify-items-start gap-2 p-3 text-sm text-muted-foreground">
        <p role={failed ? "alert" : "status"}>{m(failed ? readCopy.failed : readCopy.loading)}</p>
        {failed ? (
          <Button size="sm" variant="outline" onClick={refresh} disabled={!online}>
            {m(readCopy.retry)}
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <SwarmWorkspace
      threadRef={threadRef}
      snapshot={snapshot}
      replayThrough={state.replayThrough}
      online={ready}
      refreshEnabled={online && (state.defected || refreshing === null)}
      onRefresh={refresh}
      readError={
        result._tag === "Failure"
          ? m(failureMessage(result.cause))
          : state.defected || state.desynced
            ? m(readCopy.failed)
            : null
      }
      compatible={compatible}
      onUnsupported={onUnsupported}
      onCreate={onCreate}
    />
  );
}

function SwarmWorkspace({
  threadRef,
  snapshot,
  online,
  onRefresh,
  refreshEnabled,
  readError,
  compatible,
  onUnsupported,
  onCreate,
  replayThrough,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
  onRefresh: () => void;
  refreshEnabled: boolean;
  readError: string | null;
  compatible: boolean;
  onUnsupported: () => void;
  onCreate: (() => void) | undefined;
  replayThrough: number;
}) {
  const m = useMessages();
  const gt = useGT();
  const viewKey = swarmViewKey(threadRef, snapshot.swarm.id);
  const { updateSwarmView } = useViewActions(threadRef);
  const section = useSwarmViewState(viewKey, "section");
  const left = useSwarmViewState(viewKey, "left");
  const [receipt, setReceipt] = useState<Swarm | null>(null);
  const [beforeReceipt, setBeforeReceipt] = useState<Swarm | null>(null);
  const streamed = snapshot.swarm;
  const swap =
    receipt !== null &&
    (DateTime.toEpochMillis(receipt.updatedAt) > DateTime.toEpochMillis(streamed.updatedAt) ||
      (streamed === beforeReceipt && receipt.status !== streamed.status));
  const swarm = swap ? receipt : streamed;
  const current = swap ? { ...snapshot, swarm } : snapshot;
  const final = swarm.status === "stopped" || swarm.status === "completed";
  const tone =
    swarm.status === "active" ? "info" : swarm.status === "paused" ? "warning" : "secondary";

  function select(next: Section) {
    updateSwarmView(viewKey, (view) => ({
      section: next,
      left: next === "board" ? view.left : next,
    }));
  }

  return (
    <>
      <header className="grid shrink-0 gap-2 border-b border-border p-3 @min-[880px]:px-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <SharedTooltipTrigger
              render={<h2 className="line-clamp-2 min-w-0 text-sm font-medium wrap-anywhere" />}
              label={swarm.title}
            >
              {swarm.title}
            </SharedTooltipTrigger>
            <Badge size="sm" variant={tone}>
              {m(statusCopy[swarm.status])}
            </Badge>
          </div>
          <SharedTooltipTrigger
            label={gt`Refresh`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Refresh`}
                disabled={!refreshEnabled}
                onClick={onRefresh}
              >
                <RefreshCwIcon />
              </Button>
            }
          />
        </div>
        <SwarmBudget swarm={swarm} />
        {swarm.status === "paused" ? (
          <Notice tone={swarm.haltedReason === "emergency_stop" ? "error" : "warning"}>
            {m(swarm.haltedReason === null ? statusCopy.paused : haltCopy[swarm.haltedReason])}
          </Notice>
        ) : null}
        {readError ? <Notice tone="warning">{readError}</Notice> : null}
        {final && onCreate ? (
          <div>
            <Button size="sm" variant="ghost" disabled={!online} onClick={onCreate}>
              {m(readCopy.initialize)}
            </Button>
          </div>
        ) : null}
        <SwarmControls
          threadRef={threadRef}
          snapshot={current}
          online={online}
          onStatus={(updated) => {
            setReceipt(updated);
            setBeforeReceipt(streamed);
          }}
        />
      </header>
      <div className="border-b border-border px-3 py-2 @min-[880px]:hidden">
        <SectionPicker value={section} onChange={select} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={
            section === "board"
              ? "hidden @min-[880px]:flex @min-[880px]:w-[clamp(300px,36cqw,360px)] @min-[880px]:flex-none @min-[880px]:flex-col @min-[880px]:border-r @min-[880px]:border-border"
              : "flex min-h-0 min-w-0 flex-1 flex-col @min-[880px]:w-[clamp(300px,36cqw,360px)] @min-[880px]:flex-none @min-[880px]:border-r @min-[880px]:border-border"
          }
        >
          <div className="hidden border-b border-border px-4 py-2 @min-[880px]:block">
            <SectionPicker value={left} onChange={select} split />
          </div>
          <div
            className={
              left === "overview" ? "min-h-0 flex-1 overflow-auto p-3 @min-[880px]:p-4" : "hidden"
            }
          >
            <SwarmOverview
              threadRef={threadRef}
              snapshot={snapshot}
              visible={left === "overview"}
            />
          </div>
          <div
            className={
              left === "roster" ? "min-h-0 flex-1 overflow-auto p-3 @min-[880px]:p-4" : "hidden"
            }
          >
            <SwarmRoster
              threadRef={threadRef}
              snapshot={current}
              online={online}
              compatible={compatible}
              onUnsupported={onUnsupported}
              visible={left === "roster"}
            />
          </div>
        </div>
        <div
          className={
            section === "board"
              ? "flex min-h-0 min-w-0 flex-1"
              : "hidden @min-[880px]:flex @min-[880px]:min-h-0 @min-[880px]:min-w-0 @min-[880px]:flex-1"
          }
        >
          <SwarmBoard
            threadRef={threadRef}
            snapshot={current}
            online={online}
            replayThrough={replayThrough}
          />
        </div>
      </div>
    </>
  );
}

function SectionPicker({
  value,
  onChange,
  split = false,
}: {
  value: Section;
  onChange: (value: Section) => void;
  split?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const visibleSections: Section[] = split
    ? ["overview", "roster"]
    : ["overview", "board", "roster"];
  return (
    <ToggleGroup
      aria-label={gt`Swarm sections`}
      value={[value]}
      onValueChange={(values) => {
        const next = visibleSections.find((section) => section === values.at(-1));
        if (next) onChange(next);
      }}
    >
      {visibleSections.map((section) => (
        <ToggleGroupItem key={section} value={section}>
          {m(sections[section])}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function SwarmControls({
  threadRef,
  snapshot,
  online,
  onStatus,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
  onStatus: (swarm: Swarm) => void;
}) {
  const { environmentId } = threadRef;
  const m = useMessages();
  const lock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const { swarm, members } = snapshot;
  const stopPermission = swarmStop.permissionAtom(environmentId);
  const killPermission = swarmKill.permissionAtom(environmentId);
  const canStop = useAtomValue(stopPermission);
  const canKill = useAtomValue(killPermission);
  const stop = useAtomCommand(swarmStop, { reportFailure: false });
  const kill = useAtomCommand(swarmKill, { reportFailure: false });
  const [busy, setBusy] = useState<"pause" | "resume" | "emergency" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const action = swarm.status === "active" ? "pause" : swarm.status === "paused" ? "resume" : null;
  const emergency =
    swarm.status === "active" ||
    (swarm.status === "paused" &&
      swarm.haltedReason !== "emergency_stop" &&
      members.some((member) => member.status === "working"));

  async function control(next: "pause" | "resume" | "emergency") {
    if (
      !online ||
      (next === "emergency" ? !emergency : action !== next) ||
      !canWriteNow(next === "emergency" ? killPermission : stopPermission) ||
      !lock.acquire()
    )
      return;
    setBusy(next);
    setError(null);
    const result =
      next === "emergency"
        ? await kill({ environmentId, input: { swarmId: swarm.id } })
        : await stop({ environmentId, input: { swarmId: swarm.id, action: next } });
    lock.release();
    setBusy(null);
    if (result._tag === "Success") {
      onStatus("swarm" in result.value ? result.value.swarm : result.value);
    } else if (!isAtomCommandInterrupted(result)) {
      setError(m(failureMessage(result.cause)));
    }
  }

  if (!action || (!canStop && !canKill)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canStop ? (
        <Button
          size="sm-touch"
          variant="outline"
          disabled={!online || busy !== null}
          onClick={() => void control(action)}
        >
          {busy === action ? m(readCopy.busy) : action === "pause" ? <T>Pause</T> : <T>Resume</T>}
        </Button>
      ) : null}
      {canKill && emergency ? (
        <Button
          variant="destructive-outline"
          size="sm-touch"
          disabled={!online || busy !== null}
          onClick={() => void control("emergency")}
        >
          <OctagonAlertIcon />
          {busy === "emergency" ? m(readCopy.busy) : <T>Emergency stop</T>}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="basis-full text-xs text-destructive">
          <T>Could not change Swarm status.</T> {error}
        </p>
      ) : null}
    </div>
  );
}

function Notice({
  children,
  tone = "warning",
}: {
  children: React.ReactNode;
  tone?: "warning" | "error";
}) {
  return (
    <Alert variant={tone}>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
