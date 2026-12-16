import {
  BOT_AVATAR_DEFAULT,
  type Bot,
  type BotListEntry,
  type BotRole,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { msg, T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { BotAvatarEditor } from "./BotAvatarEditor";
import {
  avatarReceipt,
  avatarWrite,
  botAvatarOrDefault,
  sameAvatar,
  type BotAvatarChoice,
} from "./avatarState";
import { BotFields } from "./BotFields";
import { BotMcpList } from "./BotMcpList";
import { roleCopy } from "./copy";
import {
  botErrorCode,
  emptyBotForm,
  mergeTemplate,
  templateIds,
  templateRole,
  useBotRuntimeMode,
  useBotAvatarAccess,
  useUploadCreatedBotAvatar,
  useCreateBot,
  useInitializeBot,
  type BotForm,
  type BotTemplate,
} from "./state";

const templates = {
  colab: {
    title: msg("Colab specialist Bot"),
    slug: "colab-expert",
    description: msg("Design experiments and work with Colab notebooks."),
    match: /colab/i,
  },
  drive: {
    title: msg("Google Drive specialist Bot"),
    slug: "drive-expert",
    description: msg("Find and organize files in Google Drive."),
    match: /drive/i,
  },
  manager: {
    title: msg("Project manager Bot"),
    slug: "project-manager",
    description: msg("Break down project tasks and follow up on progress."),
    match: null,
  },
  blank: { title: msg("Blank custom Bot"), slug: "", description: "", match: null },
};

export function BotCreateDialog({
  environmentId,
  entries,
  projects,
  projectId,
  directoryPending,
  directoryError,
  onRetry,
  onClose,
  onCreated,
  onExisting,
}: {
  environmentId: EnvironmentId;
  entries: readonly BotListEntry[];
  projects: readonly EnvironmentProject[];
  projectId: ProjectId | null;
  directoryPending?: boolean;
  directoryError?: string | null;
  onRetry?: () => void;
  onClose: () => void;
  onCreated: (bot: Bot) => void;
  onExisting: (bot: Bot) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [role, setRole] = useState<BotRole>(projectId ? "project" : "specialist");
  const [form, setForm] = useState<BotForm>({
    ...emptyBotForm,
    projectId,
    runtimeMode: "approval-required",
  });
  const [template, setTemplate] = useState<BotTemplate>("blank");
  const [edited, setEdited] = useState<ReadonlySet<keyof BotForm>>(new Set());
  const [discard, setDiscard] = useState(false);
  const [roleChanged, setRoleChanged] = useState(false);
  const [error, setError] = useState<{ message: string; slug: boolean } | null>(null);
  const [avatar, setAvatar] = useState<BotAvatarChoice>(BOT_AVATAR_DEFAULT);
  const [avatarOpened, setAvatarOpened] = useState(false);
  const [processingAvatar, setProcessingAvatar] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<Bot | null>(null);
  const submission = useRef(false);
  const create = useCreateBot(environmentId);
  const ensure = useInitializeBot(environmentId);
  const runtimeMode = useBotRuntimeMode(environmentId, form);
  const mcp = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    m,
  );
  const upload = useUploadCreatedBotAvatar(environmentId);
  const roleAllowed = role === "secretary" ? ensure.allowed : create.allowed;
  const avatarAccess = useBotAvatarAccess(environmentId, roleAllowed, avatarOpened);
  const busy = submitting || create.busy || ensure.busy.has("create");
  const locked = busy || created !== null;
  const hasSecretary = entries.some(({ bot }) => bot.role === "secretary");
  const assigned = new Map(
    entries.flatMap(({ bot }) => (bot.boundProjectId ? [[bot.boundProjectId, bot] as const] : [])),
  );
  const project = projects.find(({ id }) => id === form.projectId);
  const canCreate =
    !directoryPending &&
    !locked &&
    !processingAvatar &&
    (avatar.kind === "default" || avatarAccess.enabled) &&
    (role === "secretary"
      ? !hasSecretary && ensure.allowed
      : create.allowed &&
        !!form.name.trim() &&
        /^[a-z0-9][a-z0-9-]{1,31}$/.test(form.slug) &&
        !!form.model &&
        runtimeMode.supported &&
        (role !== "project" || (!!project && !assigned.has(project.id))));
  const suggestion = templates[template].match;
  const candidates = suggestion
    ? (mcp.data?.servers.filter(({ name }) => suggestion.test(name)).map(({ name }) => name) ?? [])
    : [];

  function pickRole(next: BotRole) {
    if (role === next) return;
    setRoleChanged(true);
    setRole(next);
    setForm((previous) => ({
      ...previous,
      projectId: next === "project" ? previous.projectId : null,
      exclusiveMcpServers: next === "specialist" ? previous.exclusiveMcpServers : [],
    }));
  }
  function pickTemplate(next: BotTemplate) {
    setTemplate(next);
    const preset = templates[next];
    const preferred = templateRole[next];
    if (preferred) pickRole(preferred);
    setForm((current) =>
      mergeTemplate(
        current,
        {
          name: next === "blank" ? "" : m(preset.title),
          slug: preset.slug,
          description: next === "blank" ? "" : m(preset.description),
        },
        edited,
      ),
    );
  }
  function edit(patch: Partial<BotForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setEdited((previous) => new Set([...previous, ...(Object.keys(patch) as (keyof BotForm)[])]));
    setError(null);
  }
  function close() {
    if (submission.current || busy) return;
    if (created) {
      onCreated(created);
      return;
    }
    if (
      edited.size ||
      template !== "blank" ||
      roleChanged ||
      avatar.kind !== "default" ||
      processingAvatar
    )
      setDiscard(true);
    else onClose();
  }
  async function finishUpload(bot: Bot) {
    if (avatar.kind !== "local") return;
    const saved = await upload.upload(bot.id, avatar).catch(() => undefined);
    if (saved) onCreated(saved);
  }
  async function run(action: () => Promise<void>) {
    if (submission.current) return;
    submission.current = true;
    setSubmitting(true);
    await action().finally(() => {
      submission.current = false;
      setSubmitting(false);
    });
  }
  async function submit() {
    if (!canCreate) return;
    await run(createAndApplyAvatar);
  }
  async function createAndApplyAvatar() {
    setError(null);
    const model = form.model;
    const result =
      role === "secretary"
        ? await ensure.initialize(avatar.kind === "default" ? undefined : avatarWrite(avatar))
        : model
          ? await create.create({
              role,
              ...(avatar.kind === "preset" ? { avatar } : {}),
              name: form.name.trim(),
              slug: form.slug,
              description: form.description,
              ...(role === "project" && project ? { projectId: project.id } : {}),
              providerInstanceId: model.instanceId,
              model: model.model,
              options: model.options ?? [],
              runtimeMode: form.runtimeMode,
              mcpServers: form.mcpServers,
              exclusiveMcpServers: form.exclusiveMcpServers,
            })
          : undefined;
    if (!result) return;
    if (result._tag === "Success") {
      if (role !== "secretary" && avatar.kind === "local") {
        setCreated(result.value);
        await finishUpload(result.value);
        return;
      }
      if (
        role === "secretary" &&
        avatar.kind !== "default" &&
        !sameAvatar(botAvatarOrDefault(result.value), avatarReceipt(avatar))
      ) {
        toastManager.add({
          title: gt`The secretary already exists. Change its avatar in configuration.`,
        });
      }
      onCreated(result.value);
    } else {
      const code = botErrorCode(result.cause);
      setError({
        message:
          code === "slug_taken"
            ? gt`This slug is already in use.`
            : code === "project_bot_exists"
              ? gt`This project already has a Bot.`
              : gt`Could not confirm creation. Review the refreshed Bot list before trying again.`,
        slug: code === "slug_taken",
      });
    }
  }
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup>
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                <T>New Bot</T>
              </DialogTitle>
              <DialogDescription>
                <T>Choose a role and configure its model and tools.</T>
              </DialogDescription>
            </DialogHeader>
            <div className="grid min-h-0 gap-4 overflow-y-auto px-6 pb-4">
              <Select
                value={role}
                disabled={locked}
                onValueChange={(next) => {
                  if (next) pickRole(next);
                }}
              >
                <SelectTrigger aria-label={gt`Bot role`}>
                  <SelectValue>{m(roleCopy[role])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {!hasSecretary && (
                    <SelectItem value="secretary">{m(roleCopy.secretary)}</SelectItem>
                  )}
                  <SelectItem value="project" disabled={projects.length === 0}>
                    {m(roleCopy.project)}
                  </SelectItem>
                  <SelectItem value="specialist">{m(roleCopy.specialist)}</SelectItem>
                </SelectPopup>
              </Select>
              <BotAvatarEditor
                bot={{ role, slug: role === "secretary" ? "secretary" : form.slug, enabled: true }}
                environmentId={environmentId}
                value={avatar}
                disabled={locked || !avatarAccess.enabled}
                openDisabled={locked || !roleAllowed || (avatarOpened && !avatarAccess.enabled)}
                unavailable={avatarOpened ? avatarAccess.unavailable : null}
                onOpen={() => setAvatarOpened(true)}
                onChange={setAvatar}
                onProcessing={setProcessingAvatar}
                creating
              />
              {projects.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  <T>
                    Add a project to create a Project Bot. You can still create a specialist or
                    secretary.
                  </T>
                </p>
              )}
              {role !== "secretary" && (
                <>
                  <Select
                    value={template}
                    disabled={locked}
                    onValueChange={(next) => {
                      if (next) pickTemplate(next);
                    }}
                  >
                    <SelectTrigger aria-label={gt`Bot template`}>
                      <SelectValue>{m(templates[template].title)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {templateIds.map((key) => (
                        <SelectItem key={key} value={key}>
                          {m(templates[key].title)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {roleChanged && (
                    <p role="status" className="text-xs text-muted-foreground">
                      <T>
                        Project and exclusive settings are kept only for roles that support them.
                      </T>
                    </p>
                  )}
                  {role === "project" && (
                    <div className="grid gap-2">
                      <Select
                        value={form.projectId}
                        disabled={locked}
                        onValueChange={(value) => edit({ projectId: value })}
                      >
                        <SelectTrigger aria-label={gt`Project`}>
                          <SelectValue>{project?.title ?? gt`Choose a project`}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {projects.map((item) => {
                            const bot = assigned.get(item.id);
                            const sameName = projects.some(
                              (other) => other.id !== item.id && other.title === item.title,
                            );
                            return (
                              <SelectItem key={item.id} value={item.id} disabled={!!bot}>
                                {item.title}
                                {sameName && (
                                  <span className="break-all"> · {item.workspaceRoot}</span>
                                )}
                                {bot && <span>{gt`Already has ${{ name: bot.name }}`}</span>}
                              </SelectItem>
                            );
                          })}
                        </SelectPopup>
                      </Select>
                      {!projects.some(({ id }) => !assigned.has(id)) && (
                        <p>
                          <T>No unassigned projects are available.</T>
                        </p>
                      )}
                      {projects.flatMap(({ id }) => {
                        const bot = assigned.get(id);
                        return bot
                          ? [
                              <div key={id}>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={locked}
                                  onClick={() => onExisting(bot)}
                                >
                                  {gt`View existing Bot: ${{ name: bot.name }}`}
                                </Button>
                              </div>,
                            ]
                          : [];
                      })}
                    </div>
                  )}
                  <BotFields
                    environmentId={environmentId}
                    role={role}
                    value={form}
                    onChange={edit}
                    creating
                    disabled={locked || !create.allowed}
                    cwd={project?.workspaceRoot ?? null}
                    slugError={error?.slug === true}
                  />
                  {candidates.length > 0 && (
                    <div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked || !create.allowed}
                        onClick={() =>
                          edit({ mcpServers: [...new Set([...form.mcpServers, ...candidates])] })
                        }
                      >
                        {gt`Attach suggested MCP servers: ${{ servers: candidates.join(", ") }}`}
                      </Button>
                    </div>
                  )}
                  <BotMcpList
                    environmentId={environmentId}
                    role={role}
                    entries={entries}
                    original={[]}
                    value={form}
                    disabled={locked || !create.allowed}
                    onChange={edit}
                  />
                </>
              )}
              {directoryPending && (
                <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
                  {directoryError ? (
                    <>
                      <span>{directoryError}</span>
                      <Button variant="outline" size="xs" onClick={onRetry}>
                        <T>Retry</T>
                      </Button>
                    </>
                  ) : (
                    <T>Loading Bots…</T>
                  )}
                </div>
              )}
              {created && !busy && (
                <p role="alert" className="text-sm text-destructive">
                  <T>The Bot was created, but the avatar upload failed.</T>
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error.message}
                </p>
              )}
            </div>
            <DialogFooter>
              {created ? (
                <>
                  <Button type="button" variant="outline" disabled={busy} onClick={close}>
                    <T>Set it later</T>
                  </Button>
                  <Button
                    type="button"
                    disabled={busy || !upload.allowed || !avatarAccess.enabled}
                    onClick={() => void run(() => finishUpload(created))}
                  >
                    {busy ? <T>Uploading avatar…</T> : <T>Retry upload</T>}
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="outline" onClick={close} disabled={busy}>
                    <T>Cancel</T>
                  </Button>
                  <Button type="submit" disabled={!canCreate}>
                    {busy ? (
                      <T>Creating…</T>
                    ) : role === "secretary" ? (
                      <T>Initialize secretary</T>
                    ) : (
                      <T>Create Bot</T>
                    )}
                  </Button>
                </>
              )}
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Discard this new Bot?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Your changes to this form will be lost.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Continue editing</T>
            </AlertDialogClose>
            <Button variant="destructive" onClick={onClose}>
              <T>Discard changes</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
