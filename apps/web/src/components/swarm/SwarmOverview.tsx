import type {
  ScopedThreadRef,
  Swarm,
  SwarmGroup,
  SwarmOverview as Overview,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { useClientSettings } from "~/hooks/useSettings";
import { formatFullTimestamp } from "~/timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Badge } from "../ui/badge";
import { readCopy } from "./copy";

const groupStatus = {
  todo: { label: msg("To do"), variant: "secondary" },
  in_progress: { label: msg("In progress"), variant: "info" },
  blocked: { label: msg("Blocked"), variant: "warning" },
  done: { label: msg("Done"), variant: "success" },
} as const satisfies Record<SwarmGroup["status"], unknown>;

export function SwarmOverview({
  threadRef,
  overview,
  swarm,
}: {
  threadRef: ScopedThreadRef;
  overview: Overview;
  swarm: Swarm;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const shell = useQuietThreadShell(threadRef);
  const project = useProjects().find(
    (entry) => entry.environmentId === threadRef.environmentId && entry.id === swarm.projectId,
  );
  const cwd = shell?.worktreePath ?? project?.workspaceRoot;
  const done = overview.groups.filter((group) => group.status === "done").length;
  const total = overview.groups.length;

  return (
    <div className="grid gap-4">
      <details open>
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
      <section className="grid gap-2">
        <h3 className="text-sm font-medium">
          <T>Work groups</T>
        </h3>
        {total === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>No work groups yet</T>
          </p>
        ) : (
          <>
            <SwarmProgress
              label={gt`Completed: ${{ done }} / ${{ total }}`}
              value={done}
              max={total}
            />
            <ul className="grid gap-2">
              {overview.groups.map((group) => (
                <li
                  key={group.id}
                  className="min-w-0 rounded-md border border-border p-2 text-sm wrap-anywhere"
                >
                  <div className="flex flex-wrap items-start justify-between gap-1">
                    <h4 className="font-medium">{group.title}</h4>
                    <Badge size="sm" variant={groupStatus[group.status].variant}>
                      {m(groupStatus[group.status].label)}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {group.owner ?? m(msg("Unassigned"))}
                  </p>
                  {group.note ? <p className="mt-1 whitespace-pre-wrap">{group.note}</p> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {overview.timeline.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            <T>Timeline</T>
          </summary>
          <ul className="mt-2 divide-y divide-border">
            {overview.timeline.map((entry) => (
              <li
                key={JSON.stringify([
                  DateTime.toEpochMillis(entry.at),
                  entry.kind,
                  entry.path,
                  entry.caption,
                ])}
                className="py-2 text-xs"
              >
                <time dateTime={DateTime.formatIso(entry.at)} className="text-muted-foreground">
                  {formatFullTimestamp(DateTime.formatIso(entry.at), timestampFormat)}
                </time>
                {entry.caption ? <p className="wrap-anywhere">{entry.caption}</p> : null}
                <SharedTooltipTrigger
                  render={<p className="truncate font-mono text-muted-foreground" />}
                  label={entry.path}
                >
                  {entry.path}
                </SharedTooltipTrigger>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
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
    return <p className="text-xs text-muted-foreground">{m(readCopy.unknown)}</p>;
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
  const percent = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground tabular-nums">{label}</span>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemax={max}
        aria-valuenow={Math.min(max, Math.max(0, value))}
        className="h-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={
            warn && percent === 100
              ? "h-full bg-destructive"
              : warn && percent >= 80
                ? "h-full bg-warning"
                : "h-full bg-info"
          }
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
