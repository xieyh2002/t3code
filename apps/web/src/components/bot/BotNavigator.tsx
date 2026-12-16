import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { Bot, BotId, BotListEntry, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T, part, plural, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { roleColors, roleIcons } from "./BotIcons";
import { BotOpenChat } from "./BotOpenChat";
import { roleCopy } from "./copy";
import {
  botCommands,
  type BotWorkbench,
  useBotCommand,
  useBotWorkbench,
  useToggleBot,
} from "./state";

export function BotNavigator({
  environmentId,
  online,
  entries,
  projects,
  selected,
  workbench,
  onSelect,
  onCreate,
  onInitialize,
  initializing,
  enabledDirty,
}: {
  environmentId: EnvironmentId;
  online: boolean;
  entries: readonly BotListEntry[];
  projects: readonly EnvironmentProject[];
  selected: BotId | null;
  workbench: BotWorkbench;
  onSelect: (bot: Bot) => void;
  onCreate: (projectId: ProjectId | null) => void;
  onInitialize: () => void;
  initializing: boolean;
  enabledDirty: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [state, set] = useBotWorkbench(workbench);
  const create = useBotCommand(botCommands.create, environmentId);
  const ensure = useBotCommand(botCommands.ensure, environmentId);
  const query = state.filter.trim().toLowerCase();
  const visible = entries.filter(({ bot }) => {
    const project = projects.find(({ id }) => id === bot.boundProjectId);
    return [bot.name, bot.slug, project?.title ?? "", bot.description, ...bot.mcpServers].some(
      (name) => name.toLowerCase().includes(query),
    );
  });
  const secretaries = visible.filter(({ bot }) => bot.role === "secretary");
  const specialists = visible.filter(({ bot }) => bot.role === "specialist");
  const projectEntries = visible.filter(({ bot }) => bot.role === "project");
  const assigned = new Set(entries.map(({ bot }) => bot.boundProjectId));
  const unassigned = projects.filter(
    (project) => !assigned.has(project.id) && project.title.toLowerCase().includes(query),
  );
  const renderRow = (entry: BotListEntry) => (
    <BotRow
      key={entry.bot.id}
      environmentId={environmentId}
      online={online}
      entry={entry}
      onSelect={onSelect}
      current={selected === entry.bot.id}
      enabledDirty={selected === entry.bot.id && enabledDirty}
    />
  );
  return (
    <nav aria-label={gt`Bot list`} className="grid content-start gap-4 p-3 text-sm">
      <div className="grid gap-2">
        <Input
          type="search"
          value={state.filter}
          placeholder={gt`Search names, projects, or capabilities`}
          aria-label={gt`Search Bots`}
          onChange={(e) => set((current) => ({ ...current, filter: e.currentTarget.value }))}
        />
        <div>
          <Button
            size="sm-touch"
            variant="outline"
            disabled={!create.allowed}
            onClick={() => onCreate(null)}
          >
            <T>New Bot</T>
          </Button>
        </div>
      </div>
      {query && !visible.length && (
        <div className="grid justify-items-start gap-2">
          <p className="text-muted-foreground">
            <T>No matching Bots.</T>
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => set((current) => ({ ...current, filter: "" }))}
          >
            <T>Clear search</T>
          </Button>
        </div>
      )}
      <BotGroup title={m(roleCopy.secretary)} count={secretaries.length}>
        {secretaries.map(renderRow)}
        {!query && !entries.some(({ bot }) => bot.role === "secretary") && (
          <Button
            variant="outline"
            size="sm-touch"
            disabled={!ensure.allowed || initializing}
            onClick={onInitialize}
          >
            {initializing ? <T>Initializing…</T> : <T>Initialize secretary</T>}
          </Button>
        )}
      </BotGroup>
      <BotGroup title={m(roleCopy.project)} count={projectEntries.length}>
        {projectEntries.map((entry) => {
          const project = projects.find(({ id }) => id === entry.bot.boundProjectId);
          const duplicate =
            project &&
            projects.some(({ id, title }) => id !== project.id && title === project.title);
          return (
            <div key={entry.bot.id} className="grid min-w-0 gap-1">
              <p className="break-words text-xs text-muted-foreground">
                {project?.title ?? gt`Project unavailable`}
              </p>
              {duplicate && (
                <p className="break-all text-xs text-muted-foreground">{project.workspaceRoot}</p>
              )}
              {renderRow(entry)}
            </div>
          );
        })}
        {unassigned.map((project) => (
          <div key={project.id} className="flex flex-wrap items-center gap-1">
            <span className="min-w-0 break-all text-xs text-muted-foreground">
              {project.title}
              {projects.some((p) => p.title === project.title && p.id !== project.id) && (
                <> · {project.workspaceRoot}</>
              )}
            </span>
            <Button
              variant="ghost"
              size="xs"
              disabled={!create.allowed}
              onClick={() => onCreate(project.id)}
            >
              <T>New project Bot</T>
            </Button>
          </div>
        ))}
      </BotGroup>
      <BotGroup title={m(roleCopy.specialist)} count={specialists.length}>
        {specialists.map(renderRow)}
      </BotGroup>
    </nav>
  );
}

function BotGroup({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-2 border-t pt-3">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        {title}
        <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
      </h2>
      <div className="grid gap-1">{children}</div>
    </section>
  );
}

function BotRow({
  environmentId,
  online,
  entry,
  current,
  enabledDirty,
  onSelect,
}: {
  environmentId: EnvironmentId;
  online: boolean;
  entry: BotListEntry;
  current: boolean;
  enabledDirty: boolean;
  onSelect: (bot: Bot) => void;
}) {
  const gt = useGT();
  const { bot } = entry;
  const Icon = roleIcons[bot.role];
  const guard = useToggleBot(environmentId, bot.id);
  const [error, setError] = useState(false);
  const count = entry.activeRunCount;
  const exclusive = bot.exclusiveMcpServers.length;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-1 border-s-2 px-1",
        current ? "border-primary bg-accent/45" : "border-transparent",
      )}
    >
      <div className="min-w-0 flex-1">
        <Button
          variant="ghost"
          size="sm-touch"
          aria-current={current || undefined}
          title={bot.name}
          onClick={() => onSelect(bot)}
        >
          <Icon className={roleColors[bot.role]} />
          <span className="min-w-0 truncate">{bot.name}</span>
        </Button>
      </div>
      {bot.role !== "specialist" && <BotOpenChat environmentId={environmentId} bot={bot} compact />}
      {bot.role === "secretary" && (
        <Badge variant={bot.enabled && online ? "success" : "outline"}>
          {!bot.enabled ? <T>Disabled</T> : online ? <T>Online</T> : <T>Offline</T>}
        </Badge>
      )}
      {bot.role === "project" && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {gt`${plural({ count }, { one: part`${{ count }} active task`, other: part`${{ count }} active tasks` })}`}
        </span>
      )}
      {bot.role === "specialist" && (
        <>
          <Switch
            checked={bot.enabled}
            disabled={!guard.allowed || guard.busy || enabledDirty}
            title={enabledDirty ? gt`Save or discard the configuration changes first.` : undefined}
            aria-label={gt`Enable ${{ name: bot.name }}`}
            onCheckedChange={async (enabled) => {
              setError(false);
              const result = await guard.update(enabled);
              if (result?._tag === "Failure") setError(true);
            }}
          />
          <div className="flex basis-full flex-wrap items-center gap-1 break-words pb-1 text-xs text-muted-foreground">
            <span>{bot.description}</span>
            <Badge variant="outline">{gt`MCP: ${{ count: bot.mcpServers.length }}`}</Badge>
            <Badge variant="secondary">{gt`Exclusive: ${{ count: exclusive }}`}</Badge>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="basis-full text-xs text-destructive">
          <T>Could not change whether this Bot is enabled.</T>
        </p>
      )}
    </div>
  );
}
