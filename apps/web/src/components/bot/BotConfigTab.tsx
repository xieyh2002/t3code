import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { BotDetail, BotListEntry, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { formatEnvironmentQueryError } from "~/state/query";
import { Button } from "../ui/button";
import { BotAvatarEditor } from "./BotAvatarEditor";
import { botAvatarOrDefault } from "./avatarState";
import { BotFields } from "./BotFields";
import { BotMcpList } from "./BotMcpList";
import { BotOpenChat } from "./BotOpenChat";
import {
  botCommands,
  botForm,
  configChanges,
  editBotConfig,
  type BotWorkbench,
  useBotCommand,
  useBotWorkbench,
  useSaveBotConfig,
} from "./state";

export default function BotConfigTab({
  environmentId,
  detail,
  workbench,
  entries,
  projects,
  onDelete,
  onApproval,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  workbench: BotWorkbench;
  entries: readonly BotListEntry[];
  projects: readonly EnvironmentProject[];
  onDelete: () => void;
  onApproval: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const bot = detail.bot;
  const [state, set] = useBotWorkbench(workbench);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [processingAvatar, setProcessingAvatar] = useState(false);
  const [avatarReset, setAvatarReset] = useState(0);
  const save = useSaveBotConfig(environmentId, bot, workbench);
  const remove = useBotCommand(botCommands.delete, environmentId);
  const value = { ...botForm(bot), ...state.config };
  const project = projects.find(({ id }) => id === bot.boundProjectId);
  const changes = Object.keys(configChanges(bot, state.config)).length > 1;
  const busy = save.busy.has(bot.id);
  const canSave =
    save.allowed &&
    !busy &&
    !processingAvatar &&
    changes &&
    !!value.name.trim() &&
    save.runtimeModeSupported &&
    (!state.config.avatar || save.avatar.enabled);
  return (
    <div className="grid max-w-[760px] gap-4 p-3 @min-[760px]/bots:p-4">
      <div>
        <BotOpenChat environmentId={environmentId} bot={bot} />
      </div>
      {bot.role === "project" && (
        <p className="text-sm text-muted-foreground">
          {project ? gt`Bound project: ${{ project: project.title }}` : gt`Project unavailable`}
        </p>
      )}
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canSave) return;
          setSaved(false);
          setError(null);
          const result = await save.save();
          if (result === true || (result && result._tag === "Success")) setSaved(true);
          else if (result === false)
            setError(gt`Other settings were saved, but the avatar could not be saved. Try again.`);
          else if (result?._tag === "Failure")
            setError(formatEnvironmentQueryError(result.cause, m));
        }}
      >
        <BotAvatarEditor
          key={avatarReset}
          bot={bot}
          environmentId={environmentId}
          value={state.config.avatar ?? botAvatarOrDefault(bot)}
          disabled={!save.avatar.enabled || busy}
          unavailable={save.avatar.unavailable}
          onProcessing={setProcessingAvatar}
          onChange={(avatar) => {
            setError(null);
            setSaved(false);
            set((current) => editBotConfig(current, bot, { avatar }));
          }}
        />
        <BotFields
          environmentId={environmentId}
          role={bot.role}
          value={value}
          disabled={!save.allowed || busy}
          cwd={project?.workspaceRoot ?? null}
          onChange={(patch) => {
            setError(null);
            setSaved(false);
            set((current) => editBotConfig(current, bot, patch));
          }}
        />
        <BotMcpList
          environmentId={environmentId}
          role={bot.role}
          botId={bot.id}
          entries={entries}
          value={value}
          original={bot.exclusiveMcpServers}
          disabled={!save.allowed || busy}
          onChange={(patch) => {
            setSaved(false);
            set((current) => editBotConfig(current, bot, patch));
          }}
        />
        <p className="text-xs text-muted-foreground">
          <T>Changes apply to future runs.</T>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!canSave}>
            {busy ? <T>Saving…</T> : <T>Save configuration</T>}
          </Button>
          <Button
            variant="outline"
            disabled={busy || (!processingAvatar && !Object.keys(state.config).length)}
            onClick={() => {
              setAvatarReset((current) => current + 1);
              setProcessingAvatar(false);
              set((current) => ({ ...current, config: {} }));
              setError(null);
              setSaved(false);
            }}
          >
            <T>Revert changes</T>
          </Button>
          {saved && (
            <span role="status">
              <T>Configuration saved.</T>
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      <section className="grid justify-items-start gap-2 border-t pt-4">
        <h3 className="text-sm font-medium">
          <T>Dangerous actions</T>
        </h3>
        {detail.pendingApprovalCount > 0 ? (
          <Button variant="outline" onClick={onApproval}>
            <T>Review pending deletion</T>
          </Button>
        ) : (
          <Button
            variant="destructive-outline"
            disabled={!remove.allowed || busy}
            onClick={onDelete}
          >
            <T>Delete this Bot</T>
          </Button>
        )}
        {!remove.allowed && (
          <p className="text-xs text-muted-foreground">
            <T>You cannot delete this Bot in the current session.</T>
          </p>
        )}
      </section>
    </div>
  );
}
