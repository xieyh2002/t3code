import type { Bot, BotMemoryFile, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { LockIcon, PanelsTopLeftIcon } from "lucide-react";
import { useId, useState } from "react";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "~/state/query";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { memoryCopy } from "./copy";
import {
  botErrorCode,
  botMemoryRead,
  memoryBytes,
  memoryCharacters,
  memoryFiles,
  memoryLimits,
  memoryNames,
  setMemoryDraft,
  type BotWorkbench,
  useBotWorkbench,
  useSaveBotMemory,
} from "./state";

export default function BotMemoryTab({
  environmentId,
  bot,
  file,
  workbench,
  onFile,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  file: BotMemoryFile;
  workbench: BotWorkbench;
  onFile: (file: BotMemoryFile) => void;
}) {
  const [state, set] = useBotWorkbench(workbench);
  const split =
    state.split === file ? (memoryFiles.find((item) => item !== file) ?? null) : state.split;
  return (
    <div className="@container/memory grid content-start gap-3 p-3 @min-[760px]/bots:p-4">
      <div className="hidden justify-end @min-[840px]/memory:flex">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            set((current) => ({
              ...current,
              split: split ? null : (memoryFiles.find((item) => item !== file) ?? null),
            }))
          }
        >
          <PanelsTopLeftIcon />
          {split ? <T>Close split view</T> : <T>Split view</T>}
        </Button>
      </div>
      <div
        className={
          split ? "grid min-w-0 gap-4 @min-[840px]/memory:grid-cols-2" : "grid min-w-0 gap-4"
        }
      >
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file={file}
          workbench={workbench}
          onFile={(next) => {
            if (next === split) set((current) => ({ ...current, split: file }));
            onFile(next);
          }}
        />
        {split && (
          <div className="hidden min-w-0 @min-[840px]/memory:block">
            <MemoryEditor
              environmentId={environmentId}
              bot={bot}
              file={split}
              workbench={workbench}
              onFile={(next) => {
                if (next === file) onFile(split);
                set((current) => ({ ...current, split: next }));
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function MemoryEditor({
  environmentId,
  bot,
  file,
  workbench,
  onFile,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  file: BotMemoryFile;
  workbench: BotWorkbench;
  onFile: (file: BotMemoryFile) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const [state, set] = useBotWorkbench(workbench);
  const save = useSaveBotMemory(environmentId, bot.id, workbench);
  const query = useEnvironmentQuery(
    botMemoryRead({ environmentId, input: { botId: bot.id, file } }),
    m,
  );
  const document = query.data?.find((item) => item.botId === bot.id && item.file === file);
  const draft = state.memory[file];
  const active = draft?.base ?? document;
  const text = draft?.text ?? document?.content ?? "";
  const conflict =
    !!draft && (!!draft.conflict || (!!document && document.revision !== draft.base.revision));
  const bytes = memoryBytes(text);
  const limit = memoryLimits[file];
  const chars = memoryCharacters(text);
  const busy = save.busy.has(JSON.stringify([bot.id, file]));
  const canWrite = save.allowed && !!document?.writable;
  const [status, setStatus] = useState<{
    file: BotMemoryFile;
    text: string;
    error?: boolean;
  } | null>(null);
  const canSave = canWrite && !!draft && !busy && !conflict && bytes <= limit;
  async function submit() {
    if (!canSave) return;
    const result = await save.save(file);
    if (result?._tag === "Success") setStatus({ file, text: gt`Memory saved.` });
    else if (result?._tag === "Failure" && botErrorCode(result.cause) !== "memory_conflict") {
      setStatus({ file, text: formatEnvironmentQueryError(result.cause, m), error: true });
    }
  }
  return (
    <section
      aria-label={gt`Edit ${{ file: memoryNames[file] }}`}
      className="grid min-w-0 content-start gap-3"
    >
      <div className="flex flex-wrap gap-1" aria-label={gt`Memory files`}>
        {memoryFiles.map((key) => (
          <Button
            key={key}
            size="sm-touch"
            variant={key === file ? "secondary" : "ghost"}
            aria-pressed={key === file}
            title={memoryNames[key]}
            onClick={() => onFile(key)}
          >
            {m(memoryCopy[key])}
            {state.memory[key] && (
              <span aria-label={gt`Unsaved`} className="size-1.5 rounded-full bg-current" />
            )}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="inline-flex items-center gap-1 break-all font-mono text-sm">
          {file !== "learnings" && <LockIcon aria-hidden className="size-4" />}
          {memoryNames[file]}
        </label>
        {draft && (
          <Badge variant="warning">
            <T>Unsaved</T>
          </Badge>
        )}
      </div>
      {file === "learnings" ? (
        <p className="text-xs text-muted-foreground">
          <T>Delegated tasks may append general learnings very sparingly.</T>
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant="warning">
            <T>Writable only in direct chat · read-only during delegated runs</T>
          </Badge>
          <p className="text-xs text-muted-foreground">
            <T>This applies to the Bot. You can save manually if you have editing permission.</T>
          </p>
        </div>
      )}
      {file === "learnings" && (
        <p className="text-xs text-muted-foreground">
          <T>
            Bot additions are limited to 600 characters each. Keep only reusable techniques, without
            business details, one-off code, or secrets.
          </T>
        </p>
      )}
      {query.error && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          {query.error}
          <Button size="sm" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      {!active && !query.error && (
        <p role="status" aria-busy="true">
          <T>Loading memory…</T>
        </p>
      )}
      {active && (
        <>
          <div className="min-w-0">
            <Textarea
              id={id}
              rows={12}
              spellCheck={false}
              value={text}
              readOnly={!canWrite}
              aria-describedby={id + "-count"}
              aria-invalid={bytes > limit || undefined}
              onChange={(event) => {
                const text = event.currentTarget.value;
                setStatus(null);
                set((current) => setMemoryDraft(current, file, active, text));
              }}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          </div>
          <p id={id + "-count"} className="text-xs text-muted-foreground tabular-nums">
            {gt`${{ characters: chars }} characters · ${{ bytes }} / ${{ limit }} UTF-8 bytes`}
          </p>
          {bytes > limit && (
            <p role="alert" className="text-xs text-destructive">
              {gt`Over the limit by ${{ bytes: bytes - limit }} bytes.`}
            </p>
          )}
          {!canWrite && (
            <p className="text-xs text-muted-foreground">
              <T>You have read-only access.</T>
            </p>
          )}
          {conflict && (
            <div className="grid gap-2 border-y py-2">
              <p role="status" className="text-sm font-medium">
                <T>The server has a newer version.</T>
              </p>
              {document && (
                <div className="grid min-w-0 gap-2">
                  <label htmlFor={id + "-latest"}>
                    <T>Latest server version</T>
                  </label>
                  <Textarea id={id + "-latest"} readOnly rows={7} value={document.content} />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void writeTextToClipboard(text)}>
                  <T>Copy draft</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!document || !canWrite || query.isPending}
                  onClick={() => {
                    if (!document) return;
                    set((current) => ({
                      ...current,
                      memory: { ...current.memory, [file]: { base: document, text } },
                    }));
                  }}
                >
                  <T>Use latest version as merge base</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!document || query.isPending}
                  onClick={() =>
                    set((current) => ({
                      ...current,
                      memory: { ...current.memory, [file]: undefined },
                    }))
                  }
                >
                  <T>Discard draft and load latest</T>
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm-touch" disabled={!canSave} onClick={() => void submit()}>
              {busy ? <T>Saving…</T> : <T>Save</T>}
            </Button>
            {status?.file === file && (
              <span role={status.error ? "alert" : "status"}>{status.text}</span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
