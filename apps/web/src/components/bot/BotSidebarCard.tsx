import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleIcon,
  HouseIcon,
  ListTodoIcon,
  MinusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { formatRelativeTimeCompact } from "~/timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import type { SidebarProviderEntry } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { BotActivityMark, BotAvatar } from "./BotAvatar";
import { useBotHomeNavigation, useOpenBotThread } from "./BotOpenChat";
import { roleCopy } from "./copy";
import type { BotSidebarCardData, BotSidebarThread } from "./state";

const focusRing =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
type Providers = ReadonlyMap<string, SidebarProviderEntry>;

const treeRow =
  "flex min-w-0 w-full items-center gap-2 rounded-md pe-3 text-start hover:bg-sidebar-row-hover pointer-coarse:min-h-11";
const stateLabels = {
  needs_you: msg("Needs your attention"),
  working: msg("Working"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  limited: msg("Usage limit reached"),
  cancelled: msg("Cancelled"),
  idle: msg("Idle"),
  unknown: msg("Task details unavailable"),
};
const taskKinds = {
  project_task: msg("Project task"),
  delegated_run: msg("Delegated task"),
  home: msg("Home Chat"),
};

function firstLine(value: string | undefined | null) {
  return value?.trim().split("\n", 1)[0] ?? "";
}

function BotTime({
  activity,
  id,
  started,
  finished,
  working,
}: {
  activity: number | null;
  id?: string;
  started?: number | undefined;
  finished?: number | undefined;
  working?: boolean | undefined;
}) {
  const now = useNowMinute();
  const m = useMessages();
  const gt = useGT();
  const nowMs = Date.parse(`${now}:00.000Z`);
  const end = working ? nowMs : finished;
  let label: string | undefined;
  if (
    started !== undefined &&
    end !== undefined &&
    Number.isFinite(started) &&
    Number.isFinite(end)
  ) {
    const seconds = Math.max(0, Math.floor((end - started) / 1000));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    label = working
      ? minutes === 0
        ? gt`Less than a minute`
        : gt`${{ minutes }}m`
      : minutes > 0
        ? gt`${{ minutes }}m ${{ seconds: rest }}s`
        : gt`${{ seconds }}s`;
  } else if (activity !== null) {
    const value = formatRelativeTimeCompact(new Date(activity).toISOString(), nowMs, m);
    label = value?.suffix === null ? gt`now` : value?.value;
  }
  return label ? (
    <span
      id={id}
      className="shrink-0 whitespace-nowrap text-xs text-sidebar-muted-foreground tabular-nums @max-[240px]/bot-sidebar:sr-only"
    >
      {label}
    </span>
  ) : null;
}

export function BotSidebarCard({
  card,
  environmentId,
  route,
  visible,
  revealed,
  focusTask,
  search,
  history,
  providers,
  onFocus,
}: {
  card: BotSidebarCardData;
  environmentId: EnvironmentId;
  route: ScopedThreadRef | null;
  visible: boolean;
  revealed: boolean;
  focusTask: ScopedThreadRef["threadId"] | undefined;
  search: string;
  history: { loading: boolean; retry: (() => void) | undefined; load: (() => void) | undefined };
  providers: Providers;
  onFocus: (node: HTMLButtonElement | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const openThread = useOpenBotThread();
  const { setOpenMobile, isMobile } = useSidebarMobile();
  const treeId = useId();
  const showMoreRef = useRef<HTMLButtonElement>(null);
  const { bot, home, tasks, approvals, needsYouCount, workingCount } = card;
  const homeChat = useBotHomeNavigation(environmentId, bot);
  const activeId = route?.environmentId === environmentId ? route.threadId : null;
  const activeHome = activeId !== null && activeId === (home?.binding.threadId ?? bot.homeThreadId);
  const active = activeHome || tasks.some(({ binding }) => binding.threadId === activeId);
  const routeKey = active ? activeId : null;
  const [fold, setFold] = useState<{
    route: typeof routeKey;
    expanded: boolean;
    revealed: boolean;
  } | null>(null);
  const [limit, setLimit] = useState(3);
  const [searchFold, setSearchFold] = useState<{ query: string; expanded: boolean } | null>(null);
  if (searchFold && searchFold.query !== search) setSearchFold(null);
  const normallyExpanded =
    fold?.expanded === true ||
    (!(fold?.route === routeKey && fold.revealed === revealed) && (active || revealed));
  const expanded =
    searchFold?.query === search ? searchFold.expanded : Boolean(focusTask) || normallyExpanded;
  const summary = approvals.length
    ? gt`Deletion approval pending`
    : needsYouCount
      ? gt`${plural({ count: needsYouCount }, { one: part`${{ count: needsYouCount }} needs your attention`, other: part`${{ count: needsYouCount }} need your attention` })}`
      : workingCount
        ? gt`${{ count: workingCount }} working`
        : !bot.enabled
          ? gt`Disabled`
          : firstLine(card.latest?.resultPreview) ||
            firstLine(card.latest?.task) ||
            bot.description ||
            m(roleCopy[bot.role]);

  function setExpanded(open: boolean) {
    if (search) setSearchFold({ query: search, expanded: open });
    else setFold({ route: routeKey, expanded: open, revealed });
  }

  async function openHome() {
    setExpanded(true);
    if (activeHome) {
      if (isMobile) setOpenMobile(false);
    } else if (homeChat.available) {
      if ((await homeChat.open()) && isMobile) setOpenMobile(false);
    } else {
      void navigate({ to: "/bots", search: { env: environmentId, bot: bot.id } });
      if (isMobile) setOpenMobile(false);
    }
  }

  const pinned = new Set([activeId, focusTask]);
  const unshown = tasks.slice(limit).filter(({ binding }) => !pinned.has(binding.threadId)).length;
  const canPaginate = unshown > 0 || limit > 3;
  const pageLabel = unshown ? gt`Show more (${{ count: unshown }})` : gt`Show less`;
  const showMore = () => {
    if (!unshown) {
      setLimit(3);
      return;
    }
    setLimit(limit + 10);
    if (
      !history.loading &&
      !history.retry &&
      tasks.slice(limit, limit + 10).some(({ state }) => state === "unknown")
    )
      history.load?.();
  };
  return (
    <li hidden={!visible} className="min-w-0">
      <div
        className={cn(
          "flex min-w-0 items-center rounded-xl border border-transparent",
          (expanded || active) && "border-sidebar-border bg-sidebar-row-selected",
          "hover:bg-sidebar-row-hover",
        )}
      >
        <button
          type="button"
          ref={onFocus}
          aria-label={gt`Open Home Chat for ${{ name: bot.name }}`}
          aria-describedby={treeId + "-summary"}
          disabled={homeChat.busy}
          className={cn(
            "flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-start @min-[240px]/bot-sidebar:min-h-13 @min-[300px]/bot-sidebar:min-h-14",
            focusRing,
          )}
          onClick={() => void openHome()}
        >
          <BotAvatar
            bot={bot}
            environmentId={environmentId}
            surface={expanded || active ? "selected" : "sidebar"}
            state={needsYouCount ? "needs_you" : workingCount ? "working" : undefined}
          />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="flex min-w-0 items-center justify-between gap-1">
              <span
                className={cn(
                  "truncate text-sm leading-5 @min-[300px]/bot-sidebar:text-base",
                  (active || expanded) && "font-semibold",
                )}
              >
                {bot.name}
              </span>
              {workingCount > 0 ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-sm text-sidebar-muted-foreground tabular-nums"
                  aria-label={gt`${{ count: workingCount }} working`}
                >
                  <BotActivityMark kind="working" />
                  {workingCount}
                </span>
              ) : (
                <BotTime activity={card.activity} />
              )}
            </span>
            <span
              id={treeId + "-summary"}
              className="truncate text-xs leading-4 text-sidebar-muted-foreground @min-[300px]/bot-sidebar:text-sm"
            >
              {summary}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={cn(
            "grid min-h-9 min-w-6 shrink-0 place-items-center rounded-md text-sidebar-muted-foreground hover:text-sidebar-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11",
            focusRing,
          )}
          aria-label={
            expanded ? gt`Collapse ${{ name: bot.name }}` : gt`Expand ${{ name: bot.name }}`
          }
          aria-expanded={expanded}
          aria-controls={treeId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
      </div>
      {homeChat.error && (
        <p role="alert" className="px-2 text-xs text-destructive">
          <T>Could not open Home Chat. Try again.</T>
        </p>
      )}
      <ul
        id={treeId}
        hidden={!expanded}
        aria-label={gt`Chats for ${{ name: bot.name }}`}
        className="mt-0.5"
      >
        {expanded && (
          <>
            <li>
              <button
                type="button"
                className={cn(
                  treeRow,
                  "min-h-9 ps-5 text-sm",
                  focusRing,
                  activeHome && "bg-sidebar-row-selected font-medium",
                )}
                aria-current={activeHome ? "page" : undefined}
                disabled={homeChat.busy}
                onClick={() => void openHome()}
              >
                <span className="relative">
                  <HouseIcon className="size-4 text-sidebar-muted-foreground" />
                  {home?.needsYou && (
                    <span className="absolute -right-1 -bottom-1">
                      <BotActivityMark kind="needs_you" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <T>Home Chat</T>
                </span>
                {homeChat.busy ? (
                  <span className="text-xs">
                    <T>Opening…</T>
                  </span>
                ) : (
                  <>
                    {home?.working && <BotActivityMark kind="working" />}
                    <BotTime
                      activity={home?.activity ?? null}
                      started={home?.started}
                      working={home?.working}
                      finished={home?.finished}
                    />
                  </>
                )}
              </button>
            </li>
            {tasks
              .filter(({ binding }, i) => i < limit || pinned.has(binding.threadId))
              .map((task) => (
                <BotTask
                  key={task.binding.threadId}
                  task={task}
                  active={activeId === task.binding.threadId}
                  provider={providers.get(task.instanceId)}
                  onOpen={async () => {
                    await openThread({ environmentId, threadId: task.binding.threadId });
                    if (isMobile) setOpenMobile(false);
                  }}
                />
              ))}
            {history.loading && (
              <li role="status" className="ps-8 text-xs text-sidebar-muted-foreground">
                <T>Loading runs…</T>
              </li>
            )}
            {history.retry && (
              <li className="flex items-center gap-1 ps-8 text-xs text-sidebar-muted-foreground">
                <T>Could not load runs.</T>
                <Button size="xs" variant="ghost" onClick={history.retry}>
                  <T>Retry</T>
                </Button>
              </li>
            )}
            {!history.loading &&
              !history.retry &&
              history.load &&
              (limit > 3 || unshown === 0) &&
              tasks.some(({ state }, index) => index < limit && state === "unknown") && (
                <li className="ps-8">
                  <Button size="xs" variant="ghost" onClick={history.load}>
                    <T>Load earlier runs</T>
                  </Button>
                </li>
              )}
            {canPaginate && (
              <li className="flex flex-wrap gap-1 ps-8">
                <Button ref={showMoreRef} size="xs" variant="ghost" onClick={showMore}>
                  {pageLabel}
                </Button>
                {unshown > 0 && limit > 3 && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setLimit(3);
                      showMoreRef.current?.focus();
                    }}
                  >
                    <T>Show less</T>
                  </Button>
                )}
              </li>
            )}
            {approvals[0] && (
              <li>
                <button
                  type="button"
                  className={cn(treeRow, "min-h-8 ps-5 text-sm text-error-foreground", focusRing)}
                  onClick={() => {
                    const approval = approvals[0];
                    if (!approval) return;
                    if (isMobile) setOpenMobile(false);
                    void navigate({
                      to: "/bots",
                      search: {
                        env: environmentId,
                        bot: approval.targetBotId,
                        approval: approval.id,
                      },
                    });
                  }}
                >
                  <TriangleAlertIcon className="size-4 shrink-0" />
                  <span className="truncate">
                    {bot.role === "secretary" && approvals.length > 1
                      ? gt`Review deletion requests (${{ count: approvals.length }})`
                      : gt`Review deletion request`}
                  </span>
                </button>
              </li>
            )}
          </>
        )}
      </ul>
    </li>
  );
}

function BotTask({
  task,
  active,
  provider,
  onOpen,
}: {
  task: BotSidebarThread;
  active: boolean;
  provider?: SidebarProviderEntry | undefined;
  onOpen: () => void;
}) {
  const timeId = useId();
  const m = useMessages();
  const gt = useGT();
  const kind = m(taskKinds[task.binding.bindingKind]);
  const status = m(stateLabels[task.state]);
  const name = task.title ?? kind;
  return (
    <li>
      <SharedTooltipTrigger
        label={gt`${{ kind }}: ${{ name }}, ${{ status }}`}
        render={
          <button
            type="button"
            className={cn(
              treeRow,
              "min-h-8 ps-8 text-sm @max-[240px]/bot-sidebar:ps-5",
              focusRing,
              active && "bg-sidebar-row-selected font-medium",
            )}
            aria-current={active ? "page" : undefined}
            aria-describedby={task.activity === null ? undefined : timeId}
            aria-label={gt`${{ kind }}: ${{ name }}, ${{ status }}`}
            onClick={onOpen}
          />
        }
      >
        <TaskMark state={task.state} />
        {provider ? (
          <ProviderInstanceIcon
            size="compact"
            showBadge={false}
            driverKind={provider.driverKind}
            displayName={provider.displayName}
            accentColor={provider.accentColor}
            acpRegistryAgentId={provider.acpRegistryAgentId}
            acpRegistryIconUrl={provider.acpRegistryIconUrl}
          />
        ) : (
          <ListTodoIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          />
        )}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {task.state === "unknown" && (
          <span className="shrink-0 text-xs text-sidebar-muted-foreground">{status}</span>
        )}
        <BotTime
          id={timeId}
          activity={task.activity}
          started={task.started}
          finished={task.finished}
          working={task.working}
        />
      </SharedTooltipTrigger>
    </li>
  );
}

function TaskMark({ state }: { state: BotSidebarThread["state"] }) {
  switch (state) {
    case "needs_you":
    case "working":
      return <BotActivityMark kind={state} />;
    case "completed":
      return (
        <CheckCircle2Icon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-success-foreground"
        />
      );
    case "failed":
    case "limited":
      return (
        <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-error-foreground" />
      );
    case "cancelled":
      return (
        <MinusIcon aria-hidden="true" className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
      );
    default:
      return (
        <CircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-sidebar-muted-foreground"
        />
      );
  }
}
