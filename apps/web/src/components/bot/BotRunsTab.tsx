import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { Bot, BotListEntry, BotRun, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { useContext } from "react";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { formatEnvironmentQueryError } from "~/state/query";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { BotOpenChat, useOpenBotThread } from "./BotOpenChat";
import { roleCopy } from "./copy";
import {
  botFeed,
  botRunPage,
  botRunPages,
  mergeRunPages,
  type BotWorkbench,
  useBotWorkbench,
} from "./state";

const statuses = {
  queued: { variant: "secondary", label: msg("Queued"), placeholder: msg("Waiting to run") },
  running: { variant: "info", label: msg("Running"), placeholder: msg("No result yet") },
  completed: {
    variant: "success",
    label: msg("Completed"),
    placeholder: msg("No content returned"),
  },
  failed: { variant: "error", label: msg("Failed"), placeholder: msg("No result yet") },
  cancelled: {
    variant: "outline",
    label: msg("Cancelled"),
    placeholder: msg("Run did not finish"),
  },
} as const;
const callers = {
  user: msg("User"),
  secretary: roleCopy.secretary,
  project_bot: roleCopy.project,
  specialist_bot: roleCopy.specialist,
  thread: msg("Regular chat"),
};

export default function BotRunsTab({
  environmentId,
  bot,
  entries,
  workbench,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  entries: readonly BotListEntry[];
  workbench: BotWorkbench;
}) {
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const [state, set] = useBotWorkbench(workbench);
  const pages = useAtomValue(botRunPages(environmentId, bot.id, state.runCursors));
  const recent = useAtomValue(botFeed(environmentId))?.runs;
  const allPages = pages.map((page) => AsyncResult.getOrElse(page, () => null));
  const events = recent ? [...recent.values()].filter((run) => run.botId === bot.id) : [];
  const allRuns = mergeRunPages(
    allPages.map((page) => page?.runs ?? []),
    events,
  );
  const newRuns = state.acceptedRuns
    ? allRuns.filter(
        ({ id }) =>
          !state.acceptedRuns?.has(id) &&
          !allPages.some((page) => page?.runs.some((run) => run.id === id)),
      )
    : [];
  const runs = newRuns.length ? allRuns.filter((run) => !newRuns.includes(run)) : allRuns;
  const last = pages.at(-1);
  const cursor = allPages.at(-1)?.nextBefore;
  const errorIndex = pages.findIndex((page) => page._tag === "Failure");
  const error = errorIndex >= 0 ? pages[errorIndex] : undefined;
  return (
    <div className="grid content-start gap-3 p-3 @min-[760px]/bots:p-4">
      {newRuns.length > 0 && (
        <div role="status">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              set((current) => ({
                ...current,
                acceptedRuns: new Set(allRuns.map(({ id }) => id)),
              }))
            }
          >
            <T>New runs are available</T>
          </Button>
        </div>
      )}
      {pages[0]?.waiting && !runs.length && (
        <p role="status" aria-busy="true">
          <T>Loading runs…</T>
        </p>
      )}
      {pages[0]?._tag === "Success" && runs.length === 0 && (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm text-muted-foreground">
            <T>No run records yet.</T>
          </p>
          <BotOpenChat environmentId={environmentId} bot={bot} />
        </div>
      )}
      {runs.length > 0 && (
        <ol className="grid divide-y border-y">
          {runs.map((run) => (
            <RunRow
              key={run.id}
              environmentId={environmentId}
              run={run}
              callerName={entries.find(({ bot }) => bot.id === run.callerBotId)?.bot.name}
            />
          ))}
        </ol>
      )}
      {error?._tag === "Failure" && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          {formatEnvironmentQueryError(error.cause, m)}
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              registry.refresh(
                botRunPage(
                  environmentId,
                  bot.id,
                  errorIndex === 0 ? "" : (state.runCursors[errorIndex - 1] ?? ""),
                ),
              )
            }
          >
            <T>Retry</T>
          </Button>
        </div>
      )}
      {(cursor || (last?.waiting && state.runCursors.length > 0)) && (
        <div>
          <Button
            size="sm-touch"
            variant="outline"
            disabled={!!last?.waiting || !cursor || state.runCursors.includes(cursor)}
            onClick={() => {
              if (cursor)
                set((current) => ({
                  ...current,
                  runCursors: [...current.runCursors, cursor],
                  acceptedRuns: new Set(allRuns.map((run) => run.id)),
                }));
            }}
          >
            {last?.waiting ? <T>Loading runs…</T> : <T>Load earlier runs</T>}
          </Button>
        </div>
      )}
    </div>
  );
}

function RunRow({
  environmentId,
  run,
  callerName,
}: {
  environmentId: EnvironmentId;
  run: BotRun;
  callerName: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const open = useOpenBotThread();
  const threadRef = { environmentId, threadId: run.threadId };
  const shell = useQuietThreadShell(threadRef);
  const caller = useQuietThreadShell(
    run.callerThreadId ? { environmentId, threadId: run.callerThreadId } : null,
  );
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const status = statuses[run.status];
  const time = (value: DateTime.Utc) =>
    new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(DateTime.toDateUtc(value));
  const unavailable = !canRead
    ? gt`You do not have access to this thread.`
    : shell?.deletedAt
      ? gt`The execution thread was deleted.`
      : !shell
        ? gt`The execution thread is unavailable.`
        : null;
  return (
    <li className="grid min-w-0 gap-2 py-3 text-sm @min-[760px]/bots:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <time dateTime={DateTime.formatIso(run.startedAt ?? run.createdAt)}>
            {time(run.startedAt ?? run.createdAt)}
          </time>
          <Badge variant="outline">{m(callers[run.callerKind])}</Badge>
          {(callerName ?? caller?.title) && (
            <span className="break-words">{callerName ?? caller?.title}</span>
          )}
          <Badge variant={status.variant}>{m(status.label)}</Badge>
        </div>
        <p className="line-clamp-2 break-words font-medium">{run.task}</p>
        <p className="line-clamp-2 break-words text-muted-foreground">
          {run.resultPreview || m(status.placeholder)}
        </p>
        <details className="min-w-0">
          <summary className="text-xs">
            <T>Run details</T>
          </summary>
          <p className="whitespace-pre-wrap break-words">{run.task}</p>
          {run.resultPreview && (
            <p className="whitespace-pre-wrap break-words">{run.resultPreview}</p>
          )}
          {run.finishedAt && <p>{gt`Finished: ${{ time: time(run.finishedAt) }}`}</p>}
          {run.error && (
            <p className="whitespace-pre-wrap break-words text-destructive">{run.error}</p>
          )}
        </details>
      </div>
      <div className="grid justify-items-start gap-1">
        <Button
          size="sm-touch"
          variant="outline"
          disabled={!!unavailable}
          onClick={() => void open(threadRef)}
        >
          <T>Open execution thread</T>
        </Button>
        {unavailable && <p className="text-xs text-muted-foreground">{unavailable}</p>}
      </div>
    </li>
  );
}
