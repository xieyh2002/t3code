import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  SWARM_WS_METHODS,
  type ModelSelection,
  type ProjectId,
  type ScopedThreadRef,
  type SwarmMember,
  type SwarmSnapshot,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useOpenThreadFamily } from "~/components/ThreadRouteView";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { isThreadPoppedOut } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatFullTimestamp } from "~/timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { failureCopy, failureMessage, mergeCopy, readCopy, workspaceCopy } from "./copy";
import { useSwarmWriteGuard, useSwarmOperationLock } from "./hooks";
import { presets, SwarmAddMemberDialog } from "./SwarmAddMemberDialog";
import { SwarmModelPicker } from "./SwarmModelPicker";
import { SwarmWorktreeDiff } from "./SwarmWorktreeDiff";
import {
  markUnsupported,
  swarmCapabilities,
  swarmDispatch,
  swarmFailureCode,
  swarmKill,
  swarmMerge,
  swarmSession,
  unsupportedSwarm,
} from "./state";

type MergeAction = "begin" | "done" | "abort";

interface MemberMergeControls {
  allowed: boolean;
  busy: boolean;
  other: SwarmMember | undefined;
  error: string | undefined;
  run: (action: MergeAction) => void;
}

const memberStatus = {
  pending: { label: msg("Pending"), variant: "secondary" },
  working: { label: msg("Working"), variant: "info" },
  waiting: { label: msg("Waiting"), variant: "outline" },
  stopped: { label: msg("Stopped"), variant: "warning" },
  killed: { label: msg("Terminated"), variant: "error" },
} as const satisfies Record<SwarmMember["status"], unknown>;

const deliveryCopy = {
  started: msg("Started"),
  queued: msg("Queued"),
  steered: msg("Steered"),
  restarted: msg("Restarted"),
};

export function SwarmRoster({
  threadRef,
  snapshot,
  online,
  compatible,
  onUnsupported,
  visible,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
  compatible: boolean;
  onUnsupported: () => void;
  visible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = threadRef;
  const registry = useContext(RegistryContext);
  const session = useAtomValue(swarmSession(environmentId));
  const { mergeUnsupported, subscribeUnsupported } = useAtomValue(swarmCapabilities(environmentId));
  const mergePermission = swarmMerge.permissionAtom(environmentId);
  const mergeAllowed = useAtomValue(mergePermission);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const merge = useAtomCommand(swarmMerge, { reportFailure: false });
  const mergeLock = useSwarmOperationLock();
  const [mergePending, setMergePending] = useState(false);
  const [mergeError, setMergeError] = useState<{
    memberId: SwarmMember["id"];
    text: string;
  } | null>(null);
  const coordinator = useQuietThreadShell(threadRef)?.modelSelection;
  useOpenThreadFamily(threadRef, visible);
  const members = snapshot.members.toSorted(
    (left, right) => Number(left.status === "killed") - Number(right.status === "killed"),
  );
  const used = members.filter((member) => member.status !== "killed").length;
  const terminal = snapshot.swarm.status === "stopped" || snapshot.swarm.status === "completed";
  const writable = online && canRead && canOperate && !subscribeUnsupported && !terminal;
  const mergeEnabled = writable && mergeAllowed && !mergeUnsupported;

  function otherMerging(member: SwarmMember) {
    return members.find(
      (entry) =>
        entry.id !== member.id && entry.status !== "killed" && entry.mergeStartedAt != null,
    );
  }

  function canMerge(member: SwarmMember) {
    return (
      mergeEnabled &&
      member.workspace === "worktree" &&
      member.worktreePath !== null &&
      member.status !== "killed" &&
      (member.mergeStartedAt != null || member.status !== "working")
    );
  }

  async function updateMerge(member: SwarmMember, action: MergeAction) {
    if (
      !canMerge(member) ||
      (action === "begin"
        ? member.status === "working" ||
          member.mergeStartedAt != null ||
          otherMerging(member) !== undefined
        : member.mergeStartedAt == null) ||
      !canWriteNow(mergePermission) ||
      !mergeLock.acquire()
    )
      return;
    setMergePending(true);
    setMergeError(null);
    const result = await merge({
      environmentId,
      input: { swarmId: member.swarmId, memberName: member.name, action },
    });
    mergeLock.release();
    setMergePending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    if (unsupportedSwarm(result.cause, SWARM_WS_METHODS.merge)) {
      markUnsupported(registry, environmentId, session, "mergeUnsupported");
    } else {
      setMergeError({
        memberId: member.id,
        text: m(failureMessage(result.cause, SWARM_WS_METHODS.merge)),
      });
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground tabular-nums">
          {gt`Member slots: ${{ used }} / ${{ max: snapshot.swarm.budget.maxMembers }}`}
        </p>
        <SwarmAddMemberDialog
          threadRef={threadRef}
          snapshot={snapshot}
          online={online}
          compatible={compatible}
          onUnsupported={onUnsupported}
        />
      </div>
      {members.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No members yet</T>
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {members.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              threadRef={threadRef}
              status={snapshot.swarm.status}
              online={online}
              projectId={snapshot.swarm.projectId}
              coordinator={coordinator}
              writable={writable}
              mergeControls={{
                allowed: canMerge(member),
                busy: mergePending,
                other: otherMerging(member),
                error: mergeError?.memberId === member.id ? mergeError.text : undefined,
                run: (action) => void updateMerge(member, action),
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function MemberRow({
  member,
  threadRef,
  status,
  online,
  projectId,
  coordinator,
  writable,
  mergeControls,
}: {
  member: SwarmMember;
  threadRef: ScopedThreadRef;
  status: SwarmSnapshot["swarm"]["status"];
  online: boolean;
  projectId: ProjectId;
  coordinator: ModelSelection | undefined;
  writable: boolean;
  mergeControls: MemberMergeControls;
}) {
  const m = useMessages();
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const childRef =
    member.childThreadId === null
      ? null
      : scopeThreadRef(threadRef.environmentId, member.childThreadId);
  const child = useQuietThreadShell(childRef);
  const modelOptions = member.options.map(({ id, value }) => `${id}=${value}`).join(" · ");
  const path = member.worktreePath ?? child?.worktreePath;
  return (
    <li className="min-w-0 py-2">
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary
          aria-label={gt`View details for ${{ name: member.name }}`}
          className="cursor-pointer text-sm"
        >
          <span className="ml-1 inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5 align-middle">
            <span className="font-medium wrap-anywhere">{`@${member.name}`}</span>
            <Badge size="sm" variant="secondary">
              {member.preset ? m(presets[member.preset].label) : <T>Custom</T>}
            </Badge>
            <Badge size="sm" variant={memberStatus[member.status].variant}>
              {m(memberStatus[member.status].label)}
            </Badge>
            {member.forkedFrom ? (
              <Badge size="sm" variant="outline">
                {gt`Inherited from ${{ name: member.forkedFrom }}`}
              </Badge>
            ) : null}
            {member.mergeStartedAt != null ? (
              <Badge size="sm" variant="info">
                {m(mergeCopy.merging)}
              </Badge>
            ) : null}
            {member.mergedAt != null ? (
              <Badge size="sm" variant="success">
                {m(mergeCopy.merged)}
              </Badge>
            ) : null}
          </span>
        </summary>
        {expanded ? (
          <MemberDetails
            threadRef={threadRef}
            member={member}
            childRef={childRef}
            child={child}
            status={status}
            online={online}
            projectId={projectId}
            coordinator={coordinator}
            writable={writable}
            mergeControls={mergeControls}
          />
        ) : null}
      </details>
      {!expanded ? (
        <div className="mt-1 text-xs text-muted-foreground">
          <SharedTooltipTrigger
            render={<p className="truncate" />}
            label={[member.providerInstanceId, member.model, modelOptions]
              .filter(Boolean)
              .join(" · ")}
          >
            {member.providerInstanceId} · {member.model}
            {modelOptions ? ` · ${modelOptions}` : ""}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={<p className="mt-1 truncate" />}
            label={[m(workspaceCopy[member.workspace]), path, child?.branch]
              .filter(Boolean)
              .join(" · ")}
          >
            {m(workspaceCopy[member.workspace])}
            {path ? ` · ${path}` : ""}
            {child?.branch ? ` · ${child.branch}` : ""}
          </SharedTooltipTrigger>
        </div>
      ) : null}
    </li>
  );
}

function MemberDetails({
  member,
  threadRef,
  childRef,
  child,
  status,
  online,
  projectId,
  coordinator,
  writable,
  mergeControls,
}: {
  member: SwarmMember;
  threadRef: ScopedThreadRef;
  childRef: ScopedThreadRef | null;
  child: ReturnType<typeof useQuietThreadShell>;
  status: SwarmSnapshot["swarm"]["status"];
  online: boolean;
  projectId: ProjectId;
  coordinator: ModelSelection | undefined;
  writable: boolean;
  mergeControls: MemberMergeControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId } = threadRef;
  const projects = useProjects();
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const dispatchPermission = swarmDispatch.permissionAtom(environmentId);
  const killPermission = swarmKill.permissionAtom(environmentId);
  const dispatchAllowed = useAtomValue(dispatchPermission);
  const killAllowed = useAtomValue(killPermission);
  const dispatch = useAtomCommand(swarmDispatch, { reportFailure: false });
  const kill = useAtomCommand(swarmKill, { reportFailure: false });
  const dispatchLock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const killLock = useSwarmOperationLock();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [text, setText] = useState("");
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [killing, setKilling] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [confirm, setConfirm] = useState<"normal" | "force" | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [killError, setKillError] = useState<string | null>(null);
  const dead = member.status === "killed" || status === "stopped" || status === "completed";
  const canDispatch = online && dispatchAllowed && !dead && status === "active";
  const canKill = online && killAllowed && !dead;
  const project = projects.find(
    (entry) => entry.environmentId === environmentId && entry.id === projectId,
  );
  const hasRepo = Boolean(child?.branch || child?.worktreePath || project?.trackedFolders?.length);
  const worktree = member.workspace === "worktree" ? member.worktreePath : null;
  const diffAllowed =
    canReadFiles && (worktree !== null || (childRef !== null && child !== null && hasRepo));
  const path = member.worktreePath ?? child?.worktreePath;
  const mergedWorktree = member.workspace === "worktree" && member.mergedAt != null;

  function openChild(diff: boolean) {
    if (diff && !diffAllowed) return;
    if (diff && worktree !== null) {
      setDiffOpen(true);
      return;
    }
    if (childRef === null || child === null) return;
    if (diff) useRightPanelStore.getState().open(childRef, "diff");
    const target = diff
      ? childRef
      : resolveThreadOpenRoute(childRef, child, isThreadPoppedOut(threadRef));
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
  }

  async function send(mode: "queue" | "steer") {
    const body = text.trim();
    if (!canDispatch || !body || !canWriteNow(dispatchPermission) || !dispatchLock.acquire())
      return;
    setDispatchBusy(true);
    setFeedback(null);
    const result = await dispatch({
      environmentId,
      input: { swarmId: member.swarmId, memberName: member.name, text: body, mode },
    });
    dispatchLock.release();
    setDispatchBusy(false);
    if (result._tag === "Success") {
      setText((current) => (current === text ? "" : current));
      setFeedback({ text: m(deliveryCopy[result.value.delivery]), error: false });
    } else if (!isAtomCommandInterrupted(result)) {
      setFeedback({ text: m(failureMessage(result.cause)), error: true });
    }
  }

  async function terminate(mode: "normal" | "force") {
    if (!canKill || !member.name || !canWriteNow(killPermission)) return;
    if (mode === "normal" && member.workspace === "worktree" && !mergedWorktree) {
      setConfirm("force");
      return;
    }
    if (!killLock.acquire()) return;
    setKilling(true);
    setFeedback(null);
    setKillError(null);
    const result = await kill({
      environmentId,
      input: {
        swarmId: member.swarmId,
        memberName: member.name,
        ...(mode === "force" && !mergedWorktree ? { reason: "force" } : {}),
      },
    });
    killLock.release();
    setKilling(false);
    if (result._tag === "Success") {
      setConfirm(null);
      setFeedback({ text: m(memberStatus.killed.label), error: false });
    } else if (!isAtomCommandInterrupted(result)) {
      if (swarmFailureCode(Cause.squash(result.cause)) === "member_unmerged" && mode === "normal") {
        setConfirm("force");
      } else {
        const message = m(failureMessage(result.cause));
        if (confirm === null) setFeedback({ text: message, error: true });
        else setKillError(message);
      }
    }
  }

  return (
    <div className="mt-2 grid gap-3 text-xs">
      <dl className="grid grid-cols-2 gap-x-2 gap-y-1 wrap-anywhere">
        <dt className="text-muted-foreground">
          <T>Role</T>
        </dt>
        <dd>{member.role}</dd>
        <dt className="text-muted-foreground">
          <T>Provider</T>
        </dt>
        <dd>{member.providerInstanceId}</dd>
        <dt className="text-muted-foreground">
          <T>Model</T>
        </dt>
        <dd>{member.model}</dd>
        <dt className="text-muted-foreground">
          <T>Model options</T>
        </dt>
        <dd>
          {member.options.map(({ id, value }) => `${id}=${value}`).join(" · ") ||
            m(readCopy.unknown)}
        </dd>
        <dt className="text-muted-foreground">
          <T>Turns used</T>
        </dt>
        <dd className="tabular-nums">{member.turnsUsed}</dd>
        <dt className="text-muted-foreground">
          <T>Last active</T>
        </dt>
        <dd>
          {member.lastActiveAt === null
            ? m(readCopy.unknown)
            : formatFullTimestamp(DateTime.formatIso(member.lastActiveAt), timestampFormat)}
        </dd>
        <dt className="text-muted-foreground">
          <T>Branch</T>
        </dt>
        <dd>{child?.branch ?? <T>Pending sync</T>}</dd>
        <dt className="text-muted-foreground">
          <T>Workspace</T>
        </dt>
        <dd>
          {m(workspaceCopy[member.workspace])}
          {path ? <p className="font-mono">{path}</p> : null}
        </dd>
      </dl>
      {member.preset &&
      presets[member.preset].workspace === "worktree" &&
      member.workspace === "inherit" ? (
        <p className="text-warning-foreground">
          <T>Could not create a worktree. Using the shared workspace.</T>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm-touch"
          variant="outline"
          disabled={child === null}
          onClick={() => openChild(false)}
        >
          <T>Open child thread</T>
        </Button>
        <Button
          size="sm-touch"
          variant="ghost"
          disabled={!diffAllowed}
          onClick={() => openChild(true)}
        >
          {worktree === null ? <T>View diff</T> : <T>View changes</T>}
        </Button>
      </div>
      {worktree !== null && !canReadFiles && !diffOpen ? (
        <p className="text-muted-foreground">
          <T>File read access is required to view changes.</T>
        </p>
      ) : null}
      {worktree !== null && diffOpen ? (
        <SwarmWorktreeDiff
          environmentId={environmentId}
          input={{ cwd: worktree, ...(member.baseRef ? { baseRef: member.baseRef } : {}) }}
          onClose={() => setDiffOpen(false)}
        />
      ) : null}
      <SwarmModelPicker
        threadRef={threadRef}
        member={member}
        projectId={projectId}
        cwd={path ?? project?.workspaceRoot ?? null}
        coordinator={coordinator}
        eligible={writable}
      />
      {mergeControls.allowed ? (
        <div className="grid gap-1">
          <div className="flex flex-wrap gap-2">
            {member.mergeStartedAt != null ? (
              <>
                <Button
                  size="sm-touch"
                  variant="outline"
                  disabled={mergeControls.busy}
                  onClick={() => mergeControls.run("done")}
                >
                  {m(mergeCopy.done)}
                </Button>
                <Button
                  size="sm-touch"
                  variant="ghost"
                  disabled={mergeControls.busy}
                  onClick={() => mergeControls.run("abort")}
                >
                  {m(mergeCopy.abort)}
                </Button>
              </>
            ) : (
              <Button
                size="sm-touch"
                variant="outline"
                disabled={mergeControls.busy || mergeControls.other !== undefined}
                onClick={() => mergeControls.run("begin")}
              >
                {m(mergeCopy.begin)}
              </Button>
            )}
          </div>
          {mergeControls.other !== undefined && member.mergeStartedAt == null ? (
            <p className="text-muted-foreground">
              {gt`Wait for ${{ name: mergeControls.other.name }} to finish merging.`}
            </p>
          ) : null}
        </div>
      ) : null}
      {mergeControls.error ? (
        <p role="alert" className="text-destructive">
          {mergeControls.error}
        </p>
      ) : null}
      {child === null ? (
        <p className="text-muted-foreground">
          <T>The child thread is unavailable.</T>
        </p>
      ) : null}
      {!dead && dispatchAllowed ? (
        <div className="grid gap-2">
          <p className="text-muted-foreground">
            <T>This message will be public on the board.</T>
          </p>
          <Textarea
            rows={2}
            size="sm"
            aria-label={gt`Write a message for ${{ name: member.name }}`}
            value={text}
            disabled={!canDispatch}
            onChange={(event) => setText(event.currentTarget.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm-touch"
              variant="outline"
              disabled={!canDispatch || dispatchBusy || !text.trim()}
              onClick={() => void send("queue")}
            >
              {member.status === "working" ? <T>Queue message</T> : <T>Wake member</T>}
            </Button>
            <Button
              size="sm-touch"
              variant="ghost"
              disabled={!canDispatch || dispatchBusy || !text.trim()}
              onClick={() => void send("steer")}
            >
              <T>Steer current task</T>
            </Button>
          </div>
        </div>
      ) : null}
      {!dead && killAllowed ? (
        <div>
          <Button
            size="sm-touch"
            variant="destructive-outline"
            disabled={!canKill || killing}
            onClick={() => {
              setKillError(null);
              setConfirm("normal");
            }}
          >
            <T>Terminate member</T>
          </Button>
        </div>
      ) : null}
      {confirm && killAllowed ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !killing) setConfirm(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Terminate ${{ name: member.name }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {confirm === "force" ? (
                  m(failureCopy.member_unmerged)
                ) : (
                  <T>This member cannot be woken again after termination.</T>
                )}
              </AlertDialogDescription>
              {killError ? (
                <p role="alert" className="text-xs text-destructive">
                  {killError}
                </p>
              ) : null}
            </AlertDialogHeader>
            <AlertDialogFooter>
              {confirm === "force" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!diffAllowed || killing}
                  onClick={() => {
                    setConfirm(null);
                    openChild(true);
                  }}
                >
                  {worktree === null ? <T>View diff</T> : <T>View changes</T>}
                </Button>
              ) : null}
              <AlertDialogClose render={<Button size="sm" variant="outline" disabled={killing} />}>
                {m(readCopy.cancel)}
              </AlertDialogClose>
              <Button
                size="sm"
                variant="destructive"
                disabled={!canKill || killing}
                onClick={() => void terminate(confirm)}
              >
                {killing ? (
                  m(readCopy.busy)
                ) : confirm === "force" ? (
                  <T>Confirm forced termination</T>
                ) : (
                  <T>Terminate member</T>
                )}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
      {feedback ? (
        <p
          role={feedback.error ? "alert" : "status"}
          className={feedback.error ? "text-destructive" : "text-muted-foreground"}
        >
          {feedback.text}
        </p>
      ) : null}
    </div>
  );
}
