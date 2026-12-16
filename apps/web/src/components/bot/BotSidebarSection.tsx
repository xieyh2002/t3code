import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Bot, BotId, EnvironmentId } from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react";
import { lazy, Suspense, useId, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironmentIdentities, useEnvironments } from "~/state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import type { SidebarProviderEntry } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useSidebarMobile } from "../ui/sidebar";
import { BotActivityMark } from "./BotAvatar";
import { useBotHomeNavigation } from "./BotOpenChat";
import { botTitle } from "./copy";
import { useBotEntry } from "./entry";
import { BotSidebarCard } from "./BotSidebarCard";
import {
  botDirectory,
  projectBotSidebar,
  readBotSidebarFolds,
  useBotSidebarFeeds,
  type useBotSidebarPartition,
  useInitializeBot,
  useBotSidebarHistory,
  withBotSidebarCardExpanded,
  writeBotSidebarFolds,
} from "./state";

const Create = lazy(() =>
  import("./BotCreateDialog").then(({ BotCreateDialog }) => ({ default: BotCreateDialog })),
);

type Providers = ReadonlyMap<string, SidebarProviderEntry>;

const noProviders: Providers = new Map();
const roleOrder = { secretary: 0, project: 1, specialist: 2 };
const focusRing =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
export function BotSidebarSection({
  data,
  providers,
}: {
  data: ReturnType<typeof useBotSidebarPartition>["botSection"];
  providers: ReadonlyMap<string, Providers>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { setOpenMobile, isMobile } = useSidebarMobile();
  const { search: manageTarget, count: pendingCount } = useBotEntry();
  const { environments: metadata } = useEnvironments();
  const identities = useEnvironmentIdentities();
  const { environments, retry } = useBotSidebarFeeds(data.ids);
  const projects = useProjects();
  const listId = useId();
  const searchId = useId();
  const searchButton = useRef<HTMLButtonElement>(null);
  const focusCard = useRef<string | null>(null);
  const [folds, setFolds] = useState(readBotSidebarFolds);
  const latestFolds = useRef(folds);
  const [revealingCreatedBot, setRevealingCreatedBot] = useState(false);
  const [searchVisible, setSearchVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<{
    environmentId: EnvironmentId;
    identity: string;
  } | null>(null);
  const collapsed = folds.collapsed && !searchVisible && !revealingCreatedBot;
  const expandedByCard = new Map(
    folds.cards.map(([environmentId, botId, expanded]) => [
      JSON.stringify([environmentId, botId]),
      expanded,
    ]),
  );
  const term = query.trim().toLocaleLowerCase();
  const labels = new Map(metadata.map(({ environmentId, label }) => [environmentId, label]));
  const visible = environments.filter(({ status }) => status !== "hidden" && status !== "unknown");
  const catalogIds = new Set(identities.map(({ environmentId }) => environmentId));
  const createEnvironments = visible.filter(({ id, canCreate }) => canCreate && catalogIds.has(id));
  const creationEnvironment = visible.find(
    ({ id, identity }) =>
      creating?.environmentId === id && creating.identity === identity && catalogIds.has(id),
  );
  if (creating && !creationEnvironment) setCreating(null);

  function openCreate(environmentId: EnvironmentId) {
    const target = createEnvironments.find(({ id }) => id === environmentId);
    if (target?.identity) setCreating({ environmentId, identity: target.identity });
  }

  const history = useBotSidebarHistory(environments);
  const shellGroups = new Map<EnvironmentId, (typeof data.shells)[number][]>();
  for (const shell of data.shells) {
    const group = shellGroups.get(shell.environmentId) ?? [];
    group.push(shell);
    shellGroups.set(shell.environmentId, group);
  }
  const groups = visible.map(({ id, identity, feed, status, canCreate }) => ({
    identity,
    id,
    status,
    canCreate,
    cards: feed
      ? projectBotSidebar(
          id,
          feed,
          shellGroups.get(id) ?? [],
          status === "ready",
          history.records(id),
        ).sort(
          (a, b) =>
            roleOrder[a.bot.role] - roleOrder[b.bot.role] ||
            a.bot.name.localeCompare(b.bot.name) ||
            a.bot.id.localeCompare(b.bot.id),
        )
      : [],
  }));
  const needsYou = groups.reduce(
    (sum, group) => sum + group.cards.reduce((n, card) => n + card.needsYouCount, 0),
    0,
  );
  const working = groups.reduce(
    (sum, group) => sum + group.cards.reduce((n, card) => n + card.workingCount, 0),
    0,
  );
  const manageLabel = pendingCount
    ? gt`Manage Bots, ${plural(
        { count: pendingCount },
        {
          one: part`${{ count: pendingCount }} deletion request pending`,
          other: part`${{ count: pendingCount }} deletion requests pending`,
        },
      )}`
    : gt`Manage Bots`;

  function saveFolds(next: typeof folds) {
    latestFolds.current = next;
    setFolds(next);
    writeBotSidebarFolds(next);
  }

  function setCardExpanded(environmentId: EnvironmentId, botId: BotId, expanded: boolean) {
    saveFolds(withBotSidebarCardExpanded(latestFolds.current, environmentId, botId, expanded));
  }

  function pick(id: EnvironmentId, bot: Bot) {
    setCreating(null);
    setQuery("");
    setSearchVisible(false);
    setRevealingCreatedBot(true);
    setCardExpanded(id, bot.id, true);
    focusCard.current = JSON.stringify([id, bot.id]);
  }

  function clearSearch() {
    setQuery("");
    setSearchVisible(false);
    searchButton.current?.focus();
  }

  if (visible.length === 0) return null;
  return (
    <section
      aria-label={m(botTitle)}
      className="@container/bot-sidebar flex min-h-0 max-h-[38vh] shrink-0 flex-col [@media(min-height:600px)]:max-h-[48vh] [@media(min-height:850px)]:max-h-[62vh]"
    >
      <div className="flex min-h-9 shrink-0 items-center justify-between gap-1 px-2 pointer-coarse:flex-wrap">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={listId}
          className={cn(
            "flex min-h-9 min-w-0 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground pointer-coarse:min-h-11",
            focusRing,
          )}
          onClick={() => {
            setQuery("");
            setSearchVisible(false);
            setRevealingCreatedBot(false);
            saveFolds({ ...latestFolds.current, collapsed: !collapsed });
          }}
        >
          {collapsed ? (
            <ChevronRightIcon className="size-3.5 shrink-0" />
          ) : (
            <ChevronDownIcon className="size-3.5 shrink-0" />
          )}
          <span>{m(botTitle)}</span>
          {collapsed && pendingCount > 0 && (
            <span
              aria-label={manageLabel}
              className="size-1.5 shrink-0 rounded-full bg-destructive"
            />
          )}
          {collapsed && needsYou > 0 && (
            <span
              className="flex items-center gap-0.5 tabular-nums"
              aria-label={gt`${{ count: needsYou }} need attention`}
            >
              <BotActivityMark kind="needs_you" />
              {needsYou}
            </span>
          )}
          {collapsed && working > 0 && (
            <span
              className="hidden items-center gap-0.5 tabular-nums @min-[300px]/bot-sidebar:flex"
              aria-label={gt`${{ count: working }} working`}
            >
              <BotActivityMark kind="working" />
              {working}
            </span>
          )}
        </button>
        <div className="flex min-h-9 shrink-0 items-center gap-0.5 pointer-coarse:min-h-11 pointer-coarse:gap-5 pointer-coarse:px-2.5">
          <Button
            ref={searchButton}
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Search Bots`}
            title={gt`Search Bots`}
            aria-expanded={!collapsed && searchVisible}
            aria-controls={searchId}
            onClick={() => {
              if (searchVisible) clearSearch();
              else setSearchVisible(true);
            }}
          >
            <SearchIcon />
          </Button>
          <div className="relative">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={manageLabel}
              title={manageLabel}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void navigate({ to: "/bots", search: manageTarget });
              }}
            >
              <Settings2Icon />
            </Button>
            {pendingCount > 0 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute end-0.5 top-0.5 size-1.5 rounded-full bg-destructive"
              />
            )}
          </div>
          {createEnvironments.length > 1 ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New Bot`}
                    title={gt`New Bot`}
                  />
                }
              >
                <PlusIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {createEnvironments.map(({ id }, index) => (
                  <MenuItem key={id} onClick={() => openCreate(id)}>
                    {index === 0
                      ? gt`Create in ${{ environment: labels.get(id) ?? id }} (default)`
                      : gt`Create in ${{ environment: labels.get(id) ?? id }}`}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          ) : (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`New Bot`}
              title={
                createEnvironments.length
                  ? gt`New Bot`
                  : gt`Bot creation requires a writable environment`
              }
              disabled={createEnvironments.length === 0}
              onClick={() => {
                const target = createEnvironments[0];
                if (target) openCreate(target.id);
              }}
            >
              <PlusIcon />
            </Button>
          )}
        </div>
      </div>
      <div
        id={listId}
        hidden={collapsed}
        className="min-h-0 overflow-y-auto overscroll-contain px-1 pb-1"
      >
        {searchVisible && !collapsed && (
          <div className="sticky top-0 z-10 bg-sidebar px-1 pb-1">
            <Input
              id={searchId}
              size="compact"
              type="search"
              autoFocus
              aria-label={gt`Search Bot names and tasks`}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                if (query) setQuery("");
                else clearSearch();
              }}
            />
          </div>
        )}
        {groups.map(({ id, identity, cards, status, canCreate }) => {
          const projectNames = new Map(
            projects
              .filter((project) => project.environmentId === id)
              .map((project) => [project.id, project.title]),
          );
          const matches = new Set(
            cards.filter(({ bot, tasks }) => {
              if (!term) return true;
              return [
                bot.name,
                bot.slug,
                bot.description,
                bot.boundProjectId ? projectNames.get(bot.boundProjectId) : undefined,
                ...tasks.map(({ title }) => title),
              ].some((value) => value?.toLocaleLowerCase().includes(term));
            }),
          );
          return (
            <div key={JSON.stringify([id, identity])} className="grid gap-0.5">
              {groups.length > 1 && (
                <p className="truncate px-2 pt-1 text-xs font-medium text-sidebar-muted-foreground">
                  {labels.get(id) ?? id}
                </p>
              )}
              {status === "syncing" && (
                <p role="status" className="px-2 py-2 text-sm text-sidebar-muted-foreground">
                  <T>Synchronizing Bots…</T>
                </p>
              )}
              {status === "failed" && (
                <div className="flex flex-wrap items-center gap-1 px-2 text-sm">
                  <span role="status">
                    <T>Bot status is unavailable.</T>
                  </span>
                  <Button size="xs" variant="outline" onClick={() => retry(id)}>
                    <T>Retry</T>
                  </Button>
                </div>
              )}
              {status === "offline" && (
                <p role="status" className="px-2 py-2 text-sm text-sidebar-muted-foreground">
                  <T>Bots are offline</T>
                </p>
              )}
              <BotSidebarInitialize
                environmentId={id}
                show={!term && status === "ready"}
                secretary={cards.find(({ bot }) => bot.role === "secretary")?.bot ?? null}
                empty={cards.length === 0}
                canCreate={canCreate}
                onCreate={() => openCreate(id)}
                onInitialize={(bot) => setCardExpanded(id, bot.id, true)}
              />
              {term && status === "ready" && matches.size === 0 && (
                <div className="grid justify-items-start gap-1 px-2 py-1 text-sm">
                  <p>
                    <T>No matching Bots</T>
                  </p>
                  <Button size="xs" variant="ghost" onClick={() => setQuery("")}>
                    <T>Clear search</T>
                  </Button>
                </div>
              )}
              <ul aria-label={labels.get(id) ?? m(botTitle)} className="grid gap-0.5">
                {cards.map((card) => {
                  const { bot, tasks } = card;
                  const key = JSON.stringify([id, bot.id]);
                  return (
                    <BotSidebarCard
                      key={key}
                      card={card}
                      environmentId={id}
                      route={data.route}
                      visible={matches.has(card)}
                      search={term}
                      focusTask={
                        term
                          ? tasks.find(({ title }) => title?.toLocaleLowerCase().includes(term))
                              ?.binding.threadId
                          : undefined
                      }
                      history={history.controls(id, bot.id)}
                      preferredExpanded={expandedByCard.get(key)}
                      onExpandedChange={(expanded) => setCardExpanded(id, bot.id, expanded)}
                      providers={providers.get(id) ?? noProviders}
                      onFocus={(node) => {
                        if (node && focusCard.current === key) {
                          focusCard.current = null;
                          node.focus();
                        }
                      }}
                    />
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      {creating && creationEnvironment && (
        <Suspense fallback={null}>
          <SidebarCreate
            key={JSON.stringify(creating)}
            environmentId={creating.environmentId}
            onClose={() => setCreating(null)}
            onPick={(bot) => pick(creating.environmentId, bot)}
          />
        </Suspense>
      )}
    </section>
  );
}

function SidebarCreate({
  environmentId,
  onClose,
  onPick,
}: {
  environmentId: EnvironmentId;
  onClose: () => void;
  onPick: (bot: Bot) => void;
}) {
  const m = useMessages();
  const rows = useEnvironmentQuery(botDirectory(environmentId), m);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.isScratch,
  );
  return (
    <Create
      environmentId={environmentId}
      entries={rows.data ?? []}
      projects={projects}
      projectId={null}
      directoryPending={!rows.isSuccess}
      directoryError={rows.error}
      onRetry={rows.refresh}
      onClose={onClose}
      onCreated={onPick}
      onExisting={onPick}
    />
  );
}

function BotSidebarInitialize({
  environmentId,
  secretary,
  show,
  empty,
  canCreate,
  onCreate,
  onInitialize,
}: {
  environmentId: EnvironmentId;
  secretary: Bot | null;
  show: boolean;
  empty: boolean;
  canCreate: boolean;
  onCreate: () => void;
  onInitialize: (bot: Bot) => void;
}) {
  const router = useRouter();
  const m = useMessages();
  const gt = useGT();
  const { setOpenMobile, isMobile } = useSidebarMobile();
  const ensure = useInitializeBot(environmentId);
  const [createdId, setCreatedId] = useState<BotId | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const created = secretary?.id === createdId ? secretary : null;
  if (show && createdId && !created && !initializing) {
    setCreatedId(null);
    setError(null);
  }
  const home = useBotHomeNavigation(environmentId, created);
  if (!show || (secretary && !created && !initializing)) return null;
  return (
    <div className="grid justify-items-start gap-1 px-2 py-2 text-sm">
      {empty && (
        <p>
          <T>No Bots yet</T>
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        <Button
          variant="outline"
          size="xs"
          disabled={
            initializing ||
            (created ? !home.available || home.busy : !ensure.allowed || ensure.busy.has("create"))
          }
          onClick={async () => {
            const location = router.state.location;
            setInitializing(true);
            setError(null);
            const initializeAndOpen = async () => {
              const result = created ? null : await ensure.initialize();
              if (router.state.location !== location) return;
              const bot = created ?? (result?._tag === "Success" ? result.value : null);
              if (!bot) {
                if (result?._tag === "Failure")
                  setError(formatEnvironmentQueryError(result.cause, m));
                return;
              }
              setCreatedId(bot.id);
              onInitialize(bot);
              const didOpen = await home.open(bot, () => router.state.location === location);
              if (didOpen) {
                setCreatedId(null);
                if (isMobile) setOpenMobile(false);
              }
            };
            await initializeAndOpen()
              .catch(() => setError(gt`Could not initialize the secretary.`))
              .finally(() => setInitializing(false));
          }}
        >
          {initializing ? (
            <T>Opening…</T>
          ) : created ? (
            <T>Retry opening Home Chat</T>
          ) : (
            <T>Initialize secretary</T>
          )}
        </Button>
        {empty && (
          <Button variant="ghost" size="xs" disabled={!canCreate} onClick={onCreate}>
            <T>New Bot</T>
          </Button>
        )}
      </div>
      {!ensure.allowed && !created && (
        <p className="text-xs text-sidebar-muted-foreground">
          <T>You need write access to initialize a secretary.</T>
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {home.error && (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not open Home Chat. Try again.</T>
        </p>
      )}
    </div>
  );
}
