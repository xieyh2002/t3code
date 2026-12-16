import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import {
  BotId,
  EnvironmentId,
  type Bot,
  type BotApprovalId,
  type BotDetail,
  type BotListEntry,
  type BotMemoryFile,
  type ProjectId,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ListIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { lazy, Suspense, useContext, useId, useRef, useState } from "react";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Sheet, SheetPopup, SheetTitle } from "../ui/sheet";
import { SidebarInset } from "../ui/sidebar";
import { BotDeleteApprovalBanner } from "./BotDeleteApprovalBanner";
import { BotDeleteDialog } from "./BotDeleteDialog";
import { BotOverviewIcon, roleColors, roleIcons } from "./BotIcons";
import { BotNavigator } from "./BotNavigator";
import { botTitle, roleCopy, tabCopy } from "./copy";
import {
  botCommands,
  botDetail,
  botDirectory,
  botFeed,
  botLive,
  botTabs,
  createBotWorkbench,
  memoryFiles,
  memoryNames,
  pendingBotApprovals,
  type BotSearch,
  type DeleteNotice,
  type DeleteTarget,
  type BotTab,
  type BotWorkbench,
  useBotCommand,
  useBotDrafts,
  useBotEntries,
  useBotSession,
  useInitializeBot,
  useBotWorkbench,
  useSaveBotConfig,
  useSaveBotMemory,
  validBotAddressId,
} from "./state";

const Config = lazy(() => import("./BotConfigTab"));
const Memory = lazy(() => import("./BotMemoryTab"));
const Runs = lazy(() => import("./BotRunsTab"));
const Create = lazy(() =>
  import("./BotCreateDialog").then(({ BotCreateDialog }) => ({ default: BotCreateDialog })),
);

export function BotPage() {
  const search = useSearch({ from: "/_chat/bots" });
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const connected = useBotEntries();
  const primary = usePrimaryEnvironmentId();
  const back = useNavigateToMainApp();
  const selectedEnvironment =
    search.env === undefined
      ? search.bot === undefined && search.approval === undefined
        ? (connected.find(({ id, supported }) => id === primary && supported)?.id ??
          connected.find(({ supported }) => supported)?.id ??
          primary ??
          environments[0]?.environmentId)
        : undefined
      : validBotAddressId(search.env)
        ? EnvironmentId.make(search.env)
        : undefined;
  const name =
    environments.find(({ environmentId }) => environmentId === selectedEnvironment)?.label ??
    selectedEnvironment;
  const go = (next: BotSearch, replace = false) =>
    void navigate({ to: "/bots", search: next, replace });
  const picker = (
    <div className="min-w-0 max-w-full flex-initial">
      <Select
        value={selectedEnvironment ?? null}
        onValueChange={(id) => {
          if (id) go({ env: id });
        }}
      >
        <SelectTrigger size="sm" variant="ghost" aria-label={gt`Environment`}>
          <SelectValue>{name ?? gt`Choose an environment`}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {environments.map(({ environmentId, label }) => {
            const count = connected.find(({ id }) => id === environmentId)?.pending.length ?? 0;
            return (
              <SelectItem key={environmentId} value={environmentId}>
                {count ? gt`${{ name: label }} · ${{ count }} pending deletions` : label}
              </SelectItem>
            );
          })}
        </SelectPopup>
      </Select>
    </div>
  );

  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="@container/bots h-dvh min-h-0 overflow-hidden"
    >
      {selectedEnvironment ? (
        <BotEnvironment
          key={selectedEnvironment}
          environmentId={selectedEnvironment}
          label={name ?? selectedEnvironment}
          picker={picker}
          search={search}
          go={go}
          onBack={() => void back()}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="flex-wrap border-b">
            <h1 className="mr-auto text-sm font-medium">{m(botTitle)}</h1>
            {picker}
          </WorkspacePageHeader>
          <div className="grid justify-items-start gap-2 p-4">
            <p role="status">
              {search.env !== undefined ? (
                <T>The environment identifier is invalid.</T>
              ) : search.bot !== undefined || search.approval !== undefined ? (
                <T>This Bot link needs an environment.</T>
              ) : (
                <T>Connect to an environment to manage Bots.</T>
              )}
            </p>
            <Button variant="outline" size="sm" onClick={() => void back()}>
              <T>Back</T>
            </Button>
          </div>
        </>
      )}
    </SidebarInset>
  );
}

interface EnvironmentProps {
  environmentId: EnvironmentId;
  label: string;
  search: BotSearch;
  picker: React.ReactNode;
  go: (next: BotSearch, replace?: boolean) => void;
  onBack: () => void;
}
function BotEnvironment(props: EnvironmentProps) {
  const session = useBotSession(props.environmentId);
  const gt = useGT();
  if (session.readable) {
    return <Workbench key={session.identity ?? "legacy"} {...props} online={session.online} />;
  }
  return (
    <>
      <BotHeader picker={props.picker} name={undefined} />
      <div className="grid justify-items-start gap-2 p-4">
        <p role="status">
          {!session.online
            ? gt`This environment is offline or unavailable.`
            : session.known
              ? gt`You do not have permission to view Bots in this environment.`
              : gt`Checking Bot access…`}
        </p>
        <Button variant="outline" size="sm" onClick={props.onBack}>
          <T>Back</T>
        </Button>
      </div>
    </>
  );
}

function BotHeader({
  picker,
  name,
  actions,
}: {
  picker: React.ReactNode;
  name: string | undefined;
  actions?: React.ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <WorkspacePageHeader electron={isElectron} className="flex-wrap border-b">
      <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`} className="min-w-0 flex-1">
        <WorkspaceBreadcrumbItem current={!name}>
          <WorkspaceBreadcrumbText>{m(botTitle)}</WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbItem>
        {name && (
          <>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbItem current className="min-w-0">
              <WorkspaceBreadcrumbText>{name}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </>
        )}
      </WorkspaceBreadcrumb>
      {picker}
      {actions}
    </WorkspacePageHeader>
  );
}

function Workbench({
  environmentId,
  label,
  search,
  go,
  picker,
  online,
  onBack,
}: EnvironmentProps & { online: boolean }) {
  const registry = useContext(RegistryContext);
  const gt = useGT();
  const m = useMessages();
  useAtomValue(botLive(environmentId));
  const feed = useAtomValue(botFeed(environmentId));
  const directory = useEnvironmentQuery(botDirectory(environmentId), m);
  const requests = useEnvironmentQuery(pendingBotApprovals(environmentId), m);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.isScratch,
  );
  const entries =
    directory.data?.filter(({ bot }) => !feed || feed.bots.has(bot.id) || !online) ?? [];
  const secretary = entries.find(({ bot }) => bot.role === "secretary")?.bot;
  const asked =
    search.bot === undefined ? null : validBotAddressId(search.bot) ? BotId.make(search.bot) : null;
  const selected =
    asked ?? (search.bot === undefined && !search.list ? (secretary?.id ?? null) : null);
  const selectedEntry = entries.find(({ bot }) => bot.id === selected);
  const approvals = (requests.data ?? [])
    .filter(
      ({ approval }) =>
        approval.status === "pending" && (!feed || feed.approvals.has(approval.id) || !online),
    )
    .toSorted(
      (a, b) =>
        DateTime.toEpochMillis(a.approval.createdAt) -
          DateTime.toEpochMillis(b.approval.createdAt) ||
        a.approval.id.localeCompare(b.approval.id),
    )
    .map(({ approval, targetBot, impact }) => ({
      approvalId: approval.id,
      bot: targetBot,
      impact,
      reason: approval.reason,
    }));
  const [nav] = useState(createBotWorkbench);
  const [navigation, setNavigation] = useBotWorkbench(nav);
  const [creating, setCreating] = useState<{ projectId: ProjectId | null } | null>(null);
  const [notice, setNotice] = useState<DeleteNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const createGuard = useBotCommand(botCommands.create, environmentId);
  const ensure = useInitializeBot(environmentId);
  const tab = search.tab ?? "config";
  const [currentDrafts, setCurrentDrafts] = useState(() => ({
    botId: selected,
    workbench: createBotWorkbench(),
  }));
  if (currentDrafts.botId !== selected)
    setCurrentDrafts({ botId: selected, workbench: createBotWorkbench() });
  const workbench = currentDrafts.workbench;
  const drafts = useBotDrafts(workbench);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const detail = useEnvironmentQuery(selected ? botDetail(environmentId, selected) : null, m);
  const selectedDetail =
    detail.data?.kind === "bot" && detail.data.bot.id === selected ? detail.data : null;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusOnEntry = useRef(false);
  const pick = (bot: Bot) => {
    setCreating(null);
    focusOnEntry.current = true;
    if (selected === bot.id) titleRef.current?.focus();
    setNavigation((previous) => ({ ...previous, sheet: false }));
    go({
      env: environmentId,
      bot: bot.id,
      ...(search.approval ? { approval: search.approval } : {}),
    });
  };
  const list = () => {
    go({
      env: environmentId,
      list: true,
      ...(search.approval ? { approval: search.approval } : {}),
    });
  };
  function pickApproval(id: BotApprovalId) {
    go({ ...search, env: environmentId, approval: id }, true);
  }
  const refresh = () => {
    registry.refresh(botLive(environmentId));
    directory.refresh();
    requests.refresh();
    detail.refresh();
  };
  async function initialize() {
    setError(null);
    const result = await ensure.initialize();
    if (result?._tag === "Success") pick(result.value);
    else if (result?._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, m));
  }
  function onDeleteResult(target: DeleteTarget, next: DeleteNotice) {
    setNotice(next);
    if (next.result !== "rejected" && target.bot.id === selected) {
      drafts.clear();
      void go({ env: environmentId, list: true });
    }
  }
  const tabChange = (next: BotTab, file?: BotMemoryFile) =>
    go(
      {
        ...search,
        env: environmentId,
        ...(selected ? { bot: selected } : {}),
        tab: next,
        ...(file ? { file } : {}),
      },
      true,
    );
  const navigator = (
    <BotNavigator
      environmentId={environmentId}
      online={online}
      projects={projects}
      entries={entries}
      selected={selected}
      workbench={nav}
      onSelect={pick}
      onInitialize={() => void initialize()}
      initializing={ensure.busy.has("create")}
      enabledDirty={drafts.state.config.enabled !== undefined}
      onCreate={(projectId) => setCreating({ projectId })}
    />
  );
  const explicitDetail = search.bot !== undefined;
  const showDetail = selected !== null || explicitDetail;
  const visibleTarget = deleteTarget?.approvalId
    ? approvals.find(({ approvalId }) => approvalId === deleteTarget.approvalId)
    : deleteTarget?.bot.id === selectedDetail?.bot.id && !selectedDetail?.pendingApprovalCount;
  const status = !online
    ? gt`This environment is offline. Showing last synchronized data if available.`
    : (directory.error ?? requests.error ?? error);
  return (
    <>
      <BotHeader
        picker={picker}
        name={selectedEntry?.bot.name ?? selectedDetail?.bot.name}
        actions={
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Refresh Bots`}
              title={gt`Refresh Bots`}
              disabled={!online}
              onClick={refresh}
            >
              <RefreshCwIcon />
            </Button>
            <Button
              size="sm"
              disabled={!createGuard.allowed || !directory.isSuccess}
              aria-label={gt`New Bot`}
              title={gt`New Bot`}
              onClick={() => setCreating({ projectId: null })}
            >
              <PlusIcon />
              <span className="hidden @min-[520px]/bots:inline">
                <T>New Bot</T>
              </span>
            </Button>
          </>
        }
      />
      {status && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1 text-xs"
          role="status"
        >
          <span className="min-w-0 break-words">{status}</span>
          {online && (
            <Button size="xs" variant="outline" onClick={refresh}>
              <T>Retry</T>
            </Button>
          )}
          {!online && (
            <Button variant="ghost" size="xs" onClick={onBack}>
              <T>Back</T>
            </Button>
          )}
        </div>
      )}
      {notice && (
        <div role="status" className="shrink-0 border-b px-3 py-2 text-sm">
          {notice.result === "rejected"
            ? gt`Rejected. The Bot and its memory were kept.`
            : notice.result === "deleted"
              ? gt`Deleted “${{ name: notice.name }}” and its memory.`
              : gt`Deleted “${{ name: notice.name }}”. Memory directory cleanup could not be confirmed.`}
        </div>
      )}
      <BotDeleteApprovalBanner
        environmentId={environmentId}
        environmentName={label}
        approvals={approvals}
        active={search.approval}
        onPick={pickApproval}
        onConfirm={setDeleteTarget}
        onResult={onDeleteResult}
      />
      {directory.isPending && !directory.data && (
        <p role="status" aria-busy="true" className="p-4">
          <T>Loading Bots…</T>
        </p>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        {directory.data !== null && (
          <div
            className={cn(
              "w-full min-w-0 overflow-y-auto @min-[760px]/bots:w-[232px] @min-[760px]/bots:shrink-0 @min-[760px]/bots:border-e @min-[1024px]/bots:w-[272px]",
              explicitDetail && "@max-[760px]/bots:hidden",
              showDetail && navigation.collapse && "@min-[760px]/bots:@max-[1024px]/bots:hidden",
            )}
          >
            {navigator}
          </div>
        )}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            explicitDetail ? "flex" : "hidden @min-[760px]/bots:flex",
          )}
        >
          {showDetail && (
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1 @min-[1024px]/bots:hidden">
              <div className="@min-[520px]/bots:hidden">
                <Button variant="ghost" size="sm-touch" onClick={list}>
                  <ArrowLeftIcon />
                  <T>Back to list</T>
                </Button>
              </div>
              <div className="hidden @min-[520px]/bots:block @min-[760px]/bots:hidden">
                <Button
                  variant="ghost"
                  size="sm-touch"
                  onClick={() => setNavigation((previous) => ({ ...previous, sheet: true }))}
                >
                  <ListIcon />
                  <T>Bot list</T>
                </Button>
              </div>
              <div className="hidden @min-[760px]/bots:block">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setNavigation((previous) => ({ ...previous, collapse: !previous.collapse }))
                  }
                >
                  <ListIcon />
                  {navigation.collapse ? <T>Show Bot list</T> : <T>Hide Bot list</T>}
                </Button>
              </div>
            </div>
          )}
          {selectedDetail && (!feed || feed.bots.has(selectedDetail.bot.id) || !online) ? (
            <BotDetailView
              key={selectedDetail.bot.id}
              environmentId={environmentId}
              detail={selectedDetail}
              entries={entries}
              projects={projects}
              tab={tab}
              file={search.file ?? "core_memory"}
              workbench={workbench}
              search={search}
              onTab={tabChange}
              onDelete={() =>
                setDeleteTarget({ bot: selectedDetail.bot, impact: selectedDetail.deleteImpact })
              }
              onApproval={() => {
                const request = approvals.find(({ bot }) => bot.id === selected);
                if (request) pickApproval(request.approvalId);
              }}
              titleRef={(node) => {
                titleRef.current = node;
                if (node && focusOnEntry.current) {
                  node.focus();
                  focusOnEntry.current = false;
                }
              }}
            />
          ) : (
            <div className="grid min-w-0 content-start justify-items-start gap-2 p-4">
              <BotOverviewIcon className="size-8 text-muted-foreground" />
              {detail.isPending ? (
                <p role="status">
                  <T>Loading Bot details…</T>
                </p>
              ) : showDetail ? (
                <>
                  <p>
                    {search.bot !== undefined && !asked
                      ? gt`The Bot identifier is invalid.`
                      : (detail.error ?? gt`This Bot is no longer available.`)}
                  </p>
                  <Button size="sm" variant="outline" onClick={list}>
                    <T>Back to list</T>
                  </Button>
                </>
              ) : directory.isSuccess && !secretary ? (
                <>
                  <p>
                    <T>Initialize the secretary to start a direct chat.</T>
                  </p>
                  <Button
                    size="sm"
                    disabled={!ensure.allowed || ensure.busy.has("create")}
                    onClick={() => void initialize()}
                  >
                    <T>Initialize secretary</T>
                  </Button>
                </>
              ) : (
                <p>
                  <T>Select a Bot to view its details.</T>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      <Sheet
        open={navigation.sheet}
        onOpenChange={(sheet) => setNavigation((current) => ({ ...current, sheet }))}
      >
        <SheetPopup side="left">
          <SheetTitle>
            <T>Bot list</T>
          </SheetTitle>
          <div className="min-h-0 overflow-y-auto">{navigator}</div>
        </SheetPopup>
      </Sheet>
      {creating && (
        <Suspense fallback={null}>
          <Create
            environmentId={environmentId}
            entries={entries}
            projects={projects}
            projectId={creating.projectId}
            onClose={() => setCreating(null)}
            onCreated={pick}
            onExisting={pick}
          />
        </Suspense>
      )}
      {deleteTarget && (
        <BotDeleteDialog
          key={JSON.stringify([environmentId, deleteTarget.bot.id, deleteTarget.approvalId])}
          environmentId={environmentId}
          environmentName={label}
          target={deleteTarget}
          valid={online && !!visibleTarget}
          dirty={deleteTarget.bot.id === selected && drafts.dirty}
          onResult={(result) => onDeleteResult(deleteTarget, result)}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}

function BotDetailView({
  environmentId,
  detail,
  entries,
  projects,
  tab,
  file,
  workbench,
  search,
  onTab,
  onDelete,
  onApproval,
  titleRef,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  entries: readonly BotListEntry[];
  projects: readonly EnvironmentProject[];
  tab: BotTab;
  file: BotMemoryFile;
  workbench: BotWorkbench;
  search: BotSearch;
  onTab: (tab: BotTab, file?: BotMemoryFile) => void;
  onDelete: () => void;
  onApproval: () => void;
  titleRef: (node: HTMLHeadingElement | null) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const prefix = useId();
  const { bot } = detail;
  const Icon = roleIcons[bot.role];
  const drafts = useBotDrafts(workbench);
  const saveConfig = useSaveBotConfig(environmentId, bot, workbench);
  const saveMemory = useSaveBotMemory(environmentId, bot.id, workbench);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const dirtyFiles = memoryFiles.filter((key) => drafts.state.memory[key] !== undefined);
  const dirtyConfig = Object.keys(drafts.state.config).length > 0;
  const incompatibleMode = dirtyConfig && !saveConfig.runtimeModeSupported;
  const blocker = useBlocker({
    withResolver: true,
    enableBeforeUnload: drafts.dirty,
    shouldBlockFn: ({ current, next }) => {
      if (!drafts.dirty) return false;
      if (current.pathname !== next.pathname) return true;
      const location = next.search as BotSearch;
      const chosen = search.bot ?? bot.id;
      return (
        (location.env ?? environmentId) !== environmentId ||
        (location.bot ?? (location.list ? "" : bot.role === "secretary" ? bot.id : "")) !== chosen
      );
    },
  });
  async function persistPendingBeforeLeave() {
    if (dirtyConfig) {
      const result = await saveConfig.save();
      if (result !== true && result?._tag !== "Success") {
        setSaveFailed(true);
        return;
      }
    }
    for (const dirtyFile of dirtyFiles) {
      const result = await saveMemory.save(dirtyFile);
      if (result?._tag !== "Success") {
        setSaveFailed(true);
        return;
      }
    }
    blocker.proceed?.();
  }
  function saveBeforeLeaving() {
    if (incompatibleMode) return;
    setSaving(true);
    setSaveFailed(false);
    return persistPendingBeforeLeave().finally(() => {
      setSaving(false);
    });
  }
  return (
    <>
      <div className="grid min-w-0 shrink-0 gap-2 border-b px-3 pt-3 @min-[760px]/bots:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Icon className={cn("size-6 shrink-0", roleColors[bot.role])} />
          <h2 tabIndex={-1} ref={titleRef} className="min-w-0 break-words text-base font-medium">
            {bot.name}
          </h2>
          <Badge variant="outline">{m(roleCopy[bot.role])}</Badge>
          <Badge variant={bot.enabled ? "success" : "secondary"}>
            {bot.enabled ? <T>Enabled</T> : <T>Disabled</T>}
          </Badge>
        </div>
        <div
          role="tablist"
          aria-label={gt`Bot details`}
          className="flex min-w-0 flex-wrap gap-x-2"
          onKeyDown={(event) => {
            const tabs = [...event.currentTarget.querySelectorAll("button")];
            const index = tabs.findIndex((node) => node === event.target);
            const end = tabs.length - 1;
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? end
                  : event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index + end) % tabs.length
                      : null;
            if (next === null) return;
            event.preventDefault();
            tabs[next]?.focus();
          }}
        >
          {botTabs.map((key) => (
            <button
              type="button"
              role="tab"
              key={key}
              id={prefix + "-tab-" + key}
              aria-controls={prefix + "-panel-" + key}
              aria-selected={tab === key}
              tabIndex={tab === key ? 0 : -1}
              aria-label={m(tabCopy[key].title)}
              className={cn(
                "min-h-9 rounded-t-sm border-b-2 px-1 text-sm focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11",
                tab === key
                  ? "border-primary font-medium"
                  : "border-transparent text-muted-foreground",
              )}
              onClick={() => onTab(key, key === "memory" ? file : undefined)}
            >
              <span className="@min-[520px]/bots:hidden">{m(tabCopy[key].short)}</span>
              <span className="hidden @min-[520px]/bots:inline">{m(tabCopy[key].title)}</span>
              {((key === "memory" && dirtyFiles.length > 0) ||
                (key === "config" && dirtyConfig)) && (
                <span
                  aria-label={gt`Unsaved`}
                  className="ms-1 inline-block size-1.5 rounded-full bg-current"
                />
              )}
            </button>
          ))}
        </div>
      </div>
      {botTabs.map((key) => (
        <section
          role="tabpanel"
          key={key}
          id={prefix + "-panel-" + key}
          aria-labelledby={prefix + "-tab-" + key}
          hidden={tab !== key}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto focus-visible:outline-2 focus-visible:outline-ring"
        >
          {tab === key && (
            <Suspense
              fallback={
                <p role="status" className="p-4">
                  <T>Loading Bot details…</T>
                </p>
              }
            >
              {key === "config" ? (
                <Config
                  environmentId={environmentId}
                  detail={detail}
                  entries={entries}
                  projects={projects}
                  workbench={workbench}
                  onDelete={onDelete}
                  onApproval={onApproval}
                />
              ) : key === "memory" ? (
                <Memory
                  environmentId={environmentId}
                  bot={bot}
                  file={file}
                  workbench={workbench}
                  onFile={(next) => onTab("memory", next)}
                />
              ) : (
                <Runs
                  environmentId={environmentId}
                  bot={bot}
                  entries={entries}
                  workbench={workbench}
                />
              )}
            </Suspense>
          )}
        </section>
      ))}
      <AlertDialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => {
          if (!open && !saving) blocker.reset?.();
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Unsaved Bot changes</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Save or discard your changes before leaving.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1 px-6 pb-4 text-sm">
            {dirtyConfig && (
              <p>
                <T>Configuration</T>
              </p>
            )}
            {incompatibleMode && (
              <p role="alert" className="text-destructive">
                <T>The selected provider does not support this runtime mode.</T>
              </p>
            )}
            {dirtyFiles.map((key) => (
              <p key={key} className="font-mono">
                {memoryNames[key]}
              </p>
            ))}
            {saveFailed && (
              <p role="alert" className="text-destructive">
                <T>Some changes could not be saved. Continue editing to review them.</T>
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={saving} />}>
              <T>Continue editing</T>
            </AlertDialogClose>
            <Button
              variant="destructive-outline"
              disabled={saving}
              onClick={() => {
                drafts.clear();
                blocker.proceed?.();
              }}
            >
              <T>Discard changes</T>
            </Button>
            <Button
              disabled={
                saving ||
                incompatibleMode ||
                (dirtyConfig && !saveConfig.allowed) ||
                (dirtyFiles.length > 0 && !saveMemory.allowed)
              }
              onClick={() => void saveBeforeLeaving()}
            >
              {saving ? <T>Saving…</T> : <T>Save and leave</T>}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
