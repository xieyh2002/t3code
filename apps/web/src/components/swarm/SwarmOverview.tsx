import type {
  ScopedThreadRef,
  Swarm,
  SwarmGroup,
  SwarmMember,
  SwarmMessage,
  SwarmSnapshot,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { AlertTriangleIcon, CircleCheckIcon, CircleIcon, DotIcon } from "lucide-react";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { readCopy, isCoordinatorMessage, memberIndex, orderedMembers } from "./copy";
import { AllBeesIcon, CoordinatorBeeIcon, MemberBeeIcon } from "./SwarmIcons";
import { SwarmTimeline } from "./SwarmTimeline";

const groupStatus = {
  todo: {
    label: msg("To do"),
    icon: CircleIcon,
    style: "text-muted-foreground",
    fill: "bg-muted-foreground",
  },
  in_progress: {
    label: msg("In progress"),
    icon: DotIcon,
    style: "text-info-foreground",
    fill: "bg-info",
  },
  blocked: {
    label: msg("Blocked"),
    icon: AlertTriangleIcon,
    style: "text-warning-foreground font-medium",
    fill: "bg-warning",
  },
  done: {
    label: msg("Done"),
    icon: CircleCheckIcon,
    style: "text-success-foreground",
    fill: "bg-success",
  },
} satisfies Record<SwarmGroup["status"], unknown>;

export function SwarmOverview({
  threadRef,
  snapshot,
  visible,
  onOpenBoard,
  onSelectMember,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  visible: boolean;
  onOpenBoard: (memberId: SwarmMember["id"] | null) => void;
  onSelectMember: (memberId: SwarmMember["id"]) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { overview, swarm, members } = snapshot;
  const shell = useQuietThreadShell(visible ? threadRef : null);
  const project = useProjects().find(
    (entry) => entry.environmentId === threadRef.environmentId && entry.id === swarm.projectId,
  );
  const cwd = shell?.worktreePath ?? project?.workspaceRoot;
  const counts = { todo: 0, in_progress: 0, blocked: 0, done: 0 };
  for (const group of overview.groups) counts[group.status]++;
  const { done } = counts;
  const total = overview.groups.length;
  const { byName } = memberIndex(members);
  let broadcast: SwarmMessage | undefined;
  for (const message of snapshot.messages) {
    if (
      (isCoordinatorMessage(message) ||
        (message.memberId === null && message.sender === "system")) &&
      (broadcast === undefined || message.seq > broadcast.seq)
    )
      broadcast = message;
  }

  return (
    <div className="grid min-w-0 gap-3">
      <details open className="min-w-0 rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          <T>Goal</T>
        </summary>
        <div className="mt-2 min-w-0 wrap-anywhere text-sm">
          {overview.goalMarkdown.trim() ? (
            <ChatMarkdown
              text={overview.goalMarkdown}
              cwd={cwd}
              threadRef={threadRef}
              environmentId={threadRef.environmentId}
              parseRawHtml={false}
            />
          ) : (
            <p className="text-muted-foreground">
              <T>No goal yet</T>
            </p>
          )}
        </div>
      </details>
      <details open className="min-w-0 rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          <T>Work groups</T>
          {total > 0 ? (
            <span className="mt-1 block font-normal">
              <SwarmProgress
                label={gt`Completed: ${{ done }} / ${{ total }}`}
                value={done}
                max={total}
              />
            </span>
          ) : (
            <span className="mt-1 block text-xs font-normal text-muted-foreground tabular-nums">
              {gt`Completed: ${{ done }} / ${{ total }}`}
            </span>
          )}
        </summary>
        {total > 0 ? (
          <ul className="mt-2 divide-y divide-border">
            {overview.groups.map((group) => {
              const status = groupStatus[group.status];
              const owner = group.owner ? byName.get(group.owner) : undefined;
              return (
                <li
                  key={group.id}
                  className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 py-2 text-xs"
                >
                  <span className={`inline-flex items-center gap-1 ${status.style}`}>
                    <status.icon className="size-4" aria-hidden />
                    {m(status.label)}
                  </span>
                  <div className="min-w-0 flex-1 basis-24 wrap-anywhere">
                    <h4 className="text-sm font-medium">{group.title}</h4>
                    {group.note ? (
                      <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{group.note}</p>
                    ) : null}
                  </div>
                  {owner ? (
                    <span className="min-w-0 max-w-full">
                      <Button
                        variant="ghost"
                        size="sm-pill"
                        className="max-w-full"
                        aria-label={gt`View details for ${{ name: owner.name }}`}
                        onClick={() => onSelectMember(owner.id)}
                      >
                        <MemberBeeIcon
                          name={owner.name}
                          preset={owner.preset}
                          status={owner.status}
                        />
                        <span className="truncate">{`@${owner.name}`}</span>
                      </Button>
                    </span>
                  ) : (
                    <span className="text-muted-foreground wrap-anywhere">
                      {group.owner ? `@${group.owner}` : <T>Unassigned</T>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </details>
      {total === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No work groups yet</T>
        </p>
      ) : (
        <section className="grid gap-2" aria-label={gt`Work group status`}>
          <div className="flex h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            {(Object.keys(groupStatus) as (keyof typeof groupStatus)[]).map((key) => (
              <span
                key={key}
                className={groupStatus[key].fill}
                style={{ width: `${(100 * counts[key]) / total}%` }}
              />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
            {(Object.keys(groupStatus) as (keyof typeof groupStatus)[]).map((key) => (
              <li key={key} className={groupStatus[key].style}>
                {gt`${{ status: m(groupStatus[key].label) }} ${{ count: counts[key] }}`}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="grid min-w-0 gap-2" aria-label={gt`Team board shortcuts`}>
        <div className="flex min-w-0 items-start gap-3 rounded-lg border border-border p-3">
          <CoordinatorBeeIcon size="lg" className="shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-medium">
              <T>Coordinator</T>
            </h3>
            {broadcast ? (
              <>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {broadcast.sender === "system" ? <T>System</T> : <T>Coordinator</T>} · #
                  {broadcast.seq}
                </p>
                <p dir="auto" className="line-clamp-2 text-sm wrap-anywhere">
                  {broadcast.body}
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>No announcements yet</T>
              </p>
            )}
          </div>
        </div>
        <div className="flex min-w-0 gap-2 overflow-x-auto pb-1">
          <DockButton label={gt`Open all board messages`} onClick={() => onOpenBoard(null)}>
            <AllBeesIcon size="md" />
            <span>
              <T>All</T>
            </span>
          </DockButton>
          {orderedMembers(members).map((member) => (
            <DockButton
              key={member.id}
              label={gt`Open board messages from ${{ name: member.name }}`}
              onClick={() => onOpenBoard(member.id)}
            >
              <MemberBeeIcon
                size="md"
                name={member.name}
                preset={member.preset}
                status={member.status}
              />
              <span className="max-w-full truncate">{member.name}</span>
            </DockButton>
          ))}
        </div>
      </section>
      {overview.timeline.length > 0 ? (
        <SwarmTimeline
          environmentId={threadRef.environmentId}
          snapshot={snapshot}
          visible={visible}
        />
      ) : null}
    </div>
  );
}

function DockButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="size-16 shrink-0 rounded-lg border border-border">
      <Button
        variant="ghost"
        aria-label={label}
        size="sm"
        className="size-full flex-col"
        onClick={onClick}
        onFocus={(event) =>
          event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })
        }
      >
        {children}
      </Button>
    </div>
  );
}

export function SwarmBudget({ swarm }: { swarm: Swarm }) {
  const gt = useGT();
  const m = useMessages();
  const {
    totalTurnsUsed: used,
    budget: { maxTurns: max },
  } = swarm;
  if (!Number.isFinite(max) || max <= 0)
    return (
      <p className="text-xs text-muted-foreground">{gt`Turns used: ${{ used }} / ${{ max: m(readCopy.unknown) }}`}</p>
    );
  return (
    <SwarmProgress label={gt`Turns used: ${{ used }} / ${{ max }}`} value={used} max={max} warn />
  );
}

function SwarmProgress({
  label,
  value,
  max,
  warn = false,
}: {
  label: string;
  value: number;
  max: number;
  warn?: boolean;
}) {
  const boundedValue = Number.isNaN(value) ? 0 : Math.min(max, Math.max(0, value));
  const percent = (boundedValue / max) * 100;
  return (
    <span className="grid gap-1">
      <span className="text-xs text-muted-foreground tabular-nums">{label}</span>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemax={max}
        aria-valuenow={boundedValue}
        className="block h-1 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={
            warn && percent === 100
              ? "block h-full bg-destructive"
              : warn && percent >= 80
                ? "block h-full bg-warning"
                : "block h-full bg-info"
          }
          style={{ width: `${percent}%` }}
        />
      </span>
    </span>
  );
}
