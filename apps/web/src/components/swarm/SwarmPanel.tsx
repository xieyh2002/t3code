import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type ScopedThreadRef,
  type Swarm,
  type SwarmMember,
  type SwarmSnapshot,
  SWARM_WS_METHODS,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  Columns3Icon,
  LayoutListIcon,
  NetworkIcon,
  OctagonAlertIcon,
  RefreshCwIcon,
  UsersIcon,
} from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";

import { useEnvironmentScope, useEnvironmentScopeDenied } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { failureMessage, haltCopy, readCopy, statusCopy } from "./copy";
import {
  useFreshSwarmSnapshot,
  useSwarmWriteGuard,
  useSwarmList,
  useSwarmOnline,
  useSwarmOperationLock,
} from "./hooks";
import { SwarmBoard } from "./SwarmBoard";
import { SwarmGraph } from "./SwarmGraph";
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
  swarmEntrySummary,
} from "./state";

const boardPanelLabel = msg("Board");
const sections = {
  overview: { label: msg("Overview"), icon: LayoutListIcon },
  board: { label: msg({ context: "Swarm navigation" })`Board`, icon: Columns3Icon },
  roster: { label: msg("Members"), icon: UsersIcon },
  graph: { label: msg({ context: "Swarm navigation" })`Graph`, icon: NetworkIcon },
};
const sectionsInOrder: Section[] = ["overview", "board", "roster", "graph"];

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
  const count = useAtomValue(swarmEntrySummary(threadRef, swarm.id))?.working ?? null;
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
    <div className="@container/swarm flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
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
  const summary = useAtomValue(swarmEntrySummary(threadRef, swarm.id));
  const ready =
    summary !== null &&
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
      refreshEnabled={online && !state.repairing && (state.defected || refreshing === null)}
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
  const { updateSwarmView, saveBoardPosition } = useViewActions(threadRef);
  const id = useId();
  const layout = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(false);
  const [focus, setFocus] = useState<{ memberId: SwarmMember["id"] | null } | null>(null);
  const active = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "swarm",
  );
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

  const showSplit = split && section !== "graph";
  const showOverview = showSplit ? left === "overview" : section === "overview";
  const showRoster = showSplit ? left === "roster" : section === "roster";
  const showBoard = showSplit || section === "board";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize navigation semantics with the measured panel width
  useLayoutEffect(() => {
    const node = layout.current;
    if (!node) return;
    const measure = () => setSplit(node.getBoundingClientRect().width >= 880);
    measure();
    return observeResize(node, measure);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus the selected member or board area after the destination is visible
  useLayoutEffect(() => {
    if (!focus || !layout.current) return;
    const root = layout.current;
    const target =
      focus.memberId === null
        ? root.ownerDocument.getElementById(`${id}-board`)
        : root.querySelector<HTMLElement>(`[data-swarm-member-id="${CSS.escape(focus.memberId)}"]`);
    target?.scrollIntoView({ block: "nearest" });
    target?.focus({ preventScroll: true });
    setFocus(null);
  }, [focus, id]);

  function select(next: Section) {
    updateSwarmView(viewKey, (view) => ({
      section: next,
      left: next === "overview" || next === "roster" ? next : view.left,
    }));
    if (next === "board") setFocus({ memberId: null });
  }

  function openBoard(memberId: SwarmMember["id"] | null) {
    if (memberId !== null && !snapshot.members.some(({ id }) => id === memberId)) return;
    saveBoardPosition(viewKey, undefined);
    updateSwarmView(viewKey, (view) => ({
      section: "board",
      sender: memberId === null ? "" : `member:${memberId}`,
      kind: "",
      mirrored: false,
      boardQuery: "",
      boardFilterRevision: view.boardFilterRevision + 1,
    }));
    setFocus({ memberId: null });
  }

  function selectMember(memberId: SwarmMember["id"]) {
    if (!snapshot.members.some(({ id }) => id === memberId)) return;
    updateSwarmView(viewKey, () => ({
      section: "roster",
      left: "roster",
      memberQuery: "",
      expandedMemberId: memberId,
    }));
    setFocus({ memberId });
  }

  const controls = (
    <SwarmControls
      threadRef={threadRef}
      snapshot={current}
      streamed={streamed}
      online={online}
      onStatus={(updated) => {
        setReceipt(updated);
        setBeforeReceipt(streamed);
      }}
    />
  );
  const panelRole = showSplit ? "region" : "tabpanel";

  return (
    <div ref={layout} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="grid max-h-[45%] shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @min-[1024px]:grid-cols-[minmax(0,1fr)_minmax(120px,200px)_auto] overflow-y-auto p-3 @min-[880px]:px-4">
        <div className="col-span-2 flex min-w-0 items-center gap-2 @min-[880px]:col-span-1">
          <SharedTooltipTrigger
            render={<h2 className="min-w-0 truncate text-sm font-medium" />}
            label={swarm.title}
          >
            {swarm.title}
          </SharedTooltipTrigger>
          <Badge size="sm" variant={tone}>
            {m(statusCopy[swarm.status])}
          </Badge>
          {online ? (
            <span className="hidden shrink-0 items-center gap-1 text-xs text-success-foreground @min-[520px]:inline-flex">
              <span aria-hidden>●</span>
              <T>Live</T>
            </span>
          ) : null}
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
        <div className="col-span-2 flex min-w-0 items-center gap-2 @min-[520px]:col-span-1 @min-[880px]:order-3 @min-[880px]:col-span-2 @min-[1024px]:order-0 @min-[1024px]:col-span-1">
          {online ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-success-foreground @min-[520px]:hidden">
              <span aria-hidden>●</span>
              <T>Live</T>
            </span>
          ) : null}
          <div className="w-full min-w-20">
            <SwarmBudget swarm={swarm} />
          </div>
        </div>
        <div className="col-span-2 empty:hidden @min-[520px]:col-span-1">
          {final && onCreate ? (
            <Button size="sm" variant="ghost" disabled={!online} onClick={onCreate}>
              {m(readCopy.initialize)}
            </Button>
          ) : (
            controls
          )}
        </div>
        {swarm.status === "paused" || readError ? (
          <div className="order-last col-span-2 grid gap-1">
            {swarm.status === "paused" ? (
              <Notice tone={swarm.haltedReason === "emergency_stop" ? "error" : "warning"}>
                {m(swarm.haltedReason === null ? statusCopy.paused : haltCopy[swarm.haltedReason])}
              </Notice>
            ) : null}
            {readError ? <Notice tone="warning">{readError}</Notice> : null}
          </div>
        ) : null}
      </header>
      <SectionPicker
        id={id}
        value={section}
        onChange={select}
        split={showSplit}
        counts={{ board: snapshot.messages.length, roster: snapshot.members.length }}
      />
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          hidden={!showOverview && !showRoster}
          className="@container min-h-0 min-w-0 flex-1 flex-col [&:not([hidden])]:flex @min-[880px]:w-[clamp(300px,36cqw,360px)] @min-[880px]:flex-none @min-[880px]:border-e @min-[880px]:border-border @min-[1024px]:w-[360px]"
        >
          <div
            id={`${id}-overview`}
            role={panelRole}
            aria-labelledby={`${id}-tab-overview`}
            hidden={!showOverview}
            tabIndex={0}
            className="min-h-0 min-w-0 flex-1 overflow-auto p-3 @min-[880px]/swarm:p-4"
          >
            <SwarmOverview
              threadRef={threadRef}
              snapshot={current}
              visible={active && showOverview}
              onOpenBoard={openBoard}
              onSelectMember={selectMember}
            />
          </div>
          <div
            id={`${id}-roster`}
            role={panelRole}
            aria-labelledby={`${id}-tab-roster`}
            hidden={!showRoster}
            tabIndex={0}
            className="min-h-0 min-w-0 flex-1 overflow-auto p-3 @min-[880px]/swarm:p-4"
          >
            <SwarmRoster
              threadRef={threadRef}
              snapshot={current}
              online={online}
              compatible={compatible}
              onUnsupported={onUnsupported}
              visible={active && showRoster}
            />
          </div>
        </div>
        <div
          id={`${id}-board`}
          role={panelRole}
          aria-label={m(boardPanelLabel)}
          hidden={!showBoard}
          tabIndex={0}
          className="@container min-h-0 min-w-0 flex-1 [&:not([hidden])]:flex"
        >
          <SwarmBoard
            threadRef={threadRef}
            snapshot={current}
            online={online}
            replayThrough={replayThrough}
            shown={active && showBoard}
          />
        </div>
        <div
          id={`${id}-graph`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-graph`}
          hidden={section !== "graph" || !active}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-auto p-3 @min-[880px]/swarm:p-4"
        >
          {section === "graph" && active ? (
            <SwarmGraph
              snapshot={current}
              online={online}
              onSelectMember={selectMember}
              onOpenBoardMember={openBoard}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SectionPicker({
  id,
  value,
  onChange,
  split,
  counts,
}: {
  id: string;
  value: Section;
  onChange: (value: Section) => void;
  split: boolean;
  counts: { board: number; roster: number };
}) {
  const gt = useGT();
  const m = useMessages();
  const [focused, setFocused] = useState<Section | null>(null);
  return (
    <div
      role={split ? "navigation" : "tablist"}
      aria-label={gt`Swarm sections`}
      className="grid h-10 shrink-0 grid-cols-[23fr_27fr_28fr_22fr] border-b border-border bg-background px-1 @min-[520px]:flex @min-[520px]:px-3"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
      }}
    >
      {sectionsInOrder.map((section, index) => {
        const item = sections[section];
        const label = m(item.label);
        const count = section === "board" || section === "roster" ? counts[section] : undefined;
        return (
          <div
            key={section}
            className={cn(
              "relative flex h-full min-w-0 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-0.5",
              value === section ? "after:bg-foreground" : "text-muted-foreground",
            )}
          >
            <SharedTooltipTrigger
              label={label}
              render={
                <Button
                  id={`${id}-tab-${section}`}
                  variant="ghost"
                  size="sm"
                  className="h-full min-w-0 flex-1"
                  role={split ? undefined : "tab"}
                  aria-label={label}
                  aria-selected={split ? undefined : value === section}
                  aria-current={split && value === section ? "page" : undefined}
                  aria-controls={`${id}-${section}`}
                  aria-describedby={count === undefined ? undefined : `${id}-count-${section}`}
                  tabIndex={split || (focused ?? value) === section ? 0 : -1}
                  onFocus={() => setFocused(section)}
                  onClick={() => onChange(section)}
                  onKeyDown={(event) => {
                    if (split) return;
                    const length = sectionsInOrder.length;
                    const rtl =
                      event.currentTarget.ownerDocument.defaultView?.getComputedStyle(
                        event.currentTarget,
                      ).direction === "rtl";
                    const step = rtl ? -1 : 1;
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? length - 1
                          : event.key === "ArrowRight"
                            ? (index + step + length) % length
                            : event.key === "ArrowLeft"
                              ? (index - step + length) % length
                              : null;
                    if (next === null) return;
                    event.preventDefault();
                    event.currentTarget.ownerDocument
                      .getElementById(`${id}-tab-${sectionsInOrder[next]}`)
                      ?.focus();
                  }}
                />
              }
            >
              <span
                className={cn(
                  "hidden min-w-0 truncate @min-[360px]:inline",
                  value !== section && "text-muted-foreground",
                )}
              >
                {label}
              </span>
              <item.icon className="@min-[360px]:hidden" aria-hidden />
              {count === undefined ? null : (
                <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
                  {count}
                </span>
              )}
            </SharedTooltipTrigger>
            {count === undefined ? null : (
              <span className="sr-only" id={`${id}-count-${section}`}>
                {section === "board" ? gt`Messages: ${{ count }}` : gt`Team members: ${{ count }}`}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SwarmControls({
  threadRef,
  snapshot,
  streamed,
  online,
  onStatus,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  streamed: Swarm;
  online: boolean;
  onStatus: (swarm: Swarm) => void;
}) {
  const { environmentId } = threadRef;
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const lock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const { swarm } = snapshot;
  const stopPermission = swarmStop.permissionAtom(environmentId);
  const killPermission = swarmKill.permissionAtom(environmentId);
  const canStop = useAtomValue(stopPermission);
  const canKill = useAtomValue(killPermission);
  const stop = useAtomCommand(swarmStop, { reportFailure: false });
  const kill = useAtomCommand(swarmKill, { reportFailure: false });
  const [busy, setBusy] = useState<"pause" | "resume" | "emergency" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { action, emergency } = availableControls(snapshot);

  async function control(next: "pause" | "resume" | "emergency") {
    const live = registry.get(swarmLive(threadRef, swarm.id));
    if (live._tag !== "Success" || live.value.defected || live.value.desynced) return;
    const latest = live.value.snapshot;
    if (latest === null) return;
    const actions = availableControls(latest.swarm === streamed ? { ...latest, swarm } : latest);
    if (
      !online ||
      (next === "emergency" ? !actions.emergency : actions.action !== next) ||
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

function availableControls({ swarm, members }: SwarmSnapshot) {
  return {
    action: swarm.status === "active" ? "pause" : swarm.status === "paused" ? "resume" : null,
    emergency:
      swarm.status === "active" ||
      (swarm.status === "paused" &&
        swarm.haltedReason !== "emergency_stop" &&
        members.some((member) => member.status === "working")),
  } as const;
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
