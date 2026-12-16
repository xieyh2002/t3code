import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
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
import { memoryNames, useBotDeleteDecision, type DeleteTarget, type DeleteNotice } from "./state";

export function BotDeleteImpactSummary({
  target,
  environmentName,
}: {
  target: DeleteTarget;
  environmentName: string;
}) {
  const gt = useGT();
  const { bot, impact } = target;
  return (
    <div className="grid gap-1 text-xs">
      <p className="break-words">{gt`Environment: ${{ environment: environmentName }} · Bot: ${{ name: bot.name }} · Slug: ${{ slug: bot.slug }}`}</p>
      <p className="break-all">{gt`Memory directory: ${{ path: `bots/${bot.id}/` }}`}</p>
      <p className="break-words">{gt`Memory files to clean up: ${{ files: Object.values(memoryNames).join(", ") }}`}</p>
      <p>{gt`${{ files: impact.memoryFiles }} existing files, ${{ bytes: impact.memoryBytes }} bytes, ${{ bindings: impact.threadCount }} thread bindings, ${{ runs: impact.runCount }} run records`}</p>
      <p>
        <T>Deletion is irreversible. Chat history is kept and Bot thread bindings are removed.</T>
      </p>
    </div>
  );
}

export function BotDeleteDialog({
  environmentId,
  environmentName,
  target,
  valid,
  dirty,
  onClose,
  onResult,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  target: DeleteTarget;
  valid: boolean;
  dirty: boolean;
  onClose: () => void;
  onResult: (notice: DeleteNotice) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const decision = useBotDeleteDecision(environmentId, target, valid);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && decision.cancel()) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Confirm deletion (including memory)</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>Confirm that you want to permanently delete this Bot.</T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid min-h-0 gap-2 overflow-y-auto px-6 pb-4">
          <BotDeleteImpactSummary environmentName={environmentName} target={target} />
          {dirty && (
            <p className="text-sm">
              <T>Deleting this Bot also discards its unsaved changes.</T>
            </p>
          )}
          {!valid && (
            <p role="alert" className="text-sm">
              <T>This confirmation has expired. Close it and review the latest details.</T>
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={decision.submitting} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={!valid || !decision.allowed || decision.busy}
            onClick={async () => {
              const result = await decision.decide("approve");
              setError(result.error ?? null);
              if (result.notice) {
                onResult(result.notice);
                onClose();
              }
            }}
          >
            {decision.busy ? <T>Processing…</T> : <T>Confirm deletion (including memory)</T>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
