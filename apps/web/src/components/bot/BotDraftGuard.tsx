import { RegistryContext } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { useContext, useRef, useState } from "react";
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
  type BotWorkbench,
  memoryFiles,
  memoryNames,
  useBotDrafts,
  useSaveBotConfig,
  useSaveBotMemory,
} from "./state";

export function BotDraftGuard({
  environmentId,
  bot,
  workbench,
  open,
  onLeave,
  onStay,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  workbench: BotWorkbench;
  open: boolean;
  onLeave: () => void;
  onStay: () => void;
}) {
  const registry = useContext(RegistryContext);
  const drafts = useBotDrafts(workbench);
  const saveConfig = useSaveBotConfig(environmentId, bot, workbench);
  const saveMemory = useSaveBotMemory(environmentId, bot.id, workbench);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const dirtyFiles = memoryFiles.filter((key) => drafts.state.memory[key] !== undefined);
  const dirtyConfig = Object.keys(drafts.state.config).length > 0;
  const incompatibleMode = dirtyConfig && !saveConfig.runtimeModeSupported;

  async function saveBeforeLeaving(leave: () => void) {
    if (incompatibleMode || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveFailed(false);
    const persist = async () => {
      if (dirtyConfig) {
        const result = await saveConfig.save();
        if (result !== true && (!result || result._tag !== "Success")) {
          setSaveFailed(true);
          return;
        }
      }
      for (const file of dirtyFiles) {
        const result = await saveMemory.save(file);
        if (result?._tag !== "Success") {
          setSaveFailed(true);
          return;
        }
      }
      const latest = registry.get(workbench);
      if (Object.keys(latest.config).length || memoryFiles.some((file) => latest.memory[file])) {
        setSaveFailed(true);
        return;
      }
      leave();
    };
    await persist()
      .catch(() => setSaveFailed(true))
      .finally(() => {
        pending.current = false;
        setSaving(false);
      });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(open) => {
        if (!open && !saving) onStay();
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
              onLeave();
            }}
          >
            <T>Discard changes</T>
          </Button>
          <Button
            disabled={
              saving ||
              incompatibleMode ||
              (dirtyConfig &&
                (!saveConfig.allowed ||
                  (!!drafts.state.config.avatar && !saveConfig.avatar.enabled))) ||
              (dirtyFiles.length > 0 && !saveMemory.allowed)
            }
            onClick={() => void saveBeforeLeaving(onLeave)}
          >
            {saving ? <T>Saving…</T> : <T>Save and leave</T>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
