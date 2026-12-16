import type { BotApprovalId, EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { BotDeleteImpactSummary } from "./BotDeleteDialog";
import { useBotDeleteDecision, type DeleteNotice, type DeleteTarget } from "./state";

export interface PendingDelete extends DeleteTarget {
  approvalId: BotApprovalId;
  reason: string;
}

export function BotDeleteApprovalBanner({
  environmentId,
  environmentName,
  approvals,
  active,
  onPick,
  onConfirm,
  onReview,
  onResult,
}: {
  environmentId: EnvironmentId;
  environmentName: string;
  approvals: readonly PendingDelete[];
  active: string | undefined;
  onPick: (id: BotApprovalId) => void;
  onConfirm: (target: PendingDelete) => void;
  onReview?: (target: PendingDelete) => void;
  onResult: (target: PendingDelete, notice: DeleteNotice) => void;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<BotApprovalId | null>(null);
  const index = Math.max(
    0,
    approvals.findIndex(({ approvalId }) => approvalId === (active ?? picked)),
  );
  const target = approvals[index];
  if (!target) return null;
  function move(next: PendingDelete | undefined) {
    if (!next) return;
    setPicked(next.approvalId);
    onPick(next.approvalId);
  }
  return (
    <div className="max-h-[33%] shrink-0 overflow-y-auto px-3 py-2 @min-[760px]/bots:px-4">
      <Alert
        variant="warning"
        controlAlignment="first-line"
        role="region"
        aria-label={gt`Pending Bot deletions`}
      >
        <TriangleAlertIcon />
        <AlertTitle>
          <span
            tabIndex={-1}
            data-bot-approval-title
          >{gt`Secretary Bot requests deletion of “${{ name: target.bot.name }}”`}</span>
        </AlertTitle>
        <AlertDescription>
          <div className="grid w-full min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-live="polite"
                className="tabular-nums"
              >{gt`Request ${{ index: index + 1 }} of ${{ count: approvals.length }}`}</span>
              {approvals.length > 1 && (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={index === 0}
                    onClick={() => move(approvals[index - 1])}
                  >
                    <T>Previous request</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={index + 1 >= approvals.length}
                    onClick={() => move(approvals[index + 1])}
                  >
                    <T>Next request</T>
                  </Button>
                </>
              )}
              {onReview && (
                <Button size="xs" variant="ghost" onClick={() => onReview(target)}>
                  <T>Open full workbench</T>
                </Button>
              )}
            </div>
            <details open>
              <summary>
                <T>Reason</T>
              </summary>
              <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                {target.reason || gt`No reason provided`}
              </p>
            </details>
            <BotDeleteImpactSummary target={target} environmentName={environmentName} />
            <ApprovalActions
              key={target.approvalId}
              environmentId={environmentId}
              target={target}
              onConfirm={onConfirm}
              onResult={onResult}
            />
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function ApprovalActions({
  environmentId,
  target,
  onConfirm,
  onResult,
}: {
  environmentId: EnvironmentId;
  target: PendingDelete;
  onConfirm: (target: PendingDelete) => void;
  onResult: (target: PendingDelete, notice: DeleteNotice) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const decision = useBotDeleteDecision(environmentId, target);
  return (
    <div className="grid justify-items-start gap-2 @min-[520px]/bots:flex @min-[520px]/bots:flex-wrap">
      <Button
        variant="outline"
        size="sm-touch"
        disabled={!decision.allowed || decision.busy}
        onClick={async () => {
          const result = await decision.decide("reject");
          setError(result.error ?? null);
          if (result.notice) onResult(target, result.notice);
        }}
      >
        <T>Reject</T>
      </Button>
      <Button
        variant="destructive"
        size="sm-touch"
        disabled={!decision.allowed || decision.busy}
        onClick={() => onConfirm(target)}
      >
        {decision.busy ? <T>Processing…</T> : <T>Confirm deletion (including memory)</T>}
      </Button>
      {!decision.allowed && (
        <p>
          <T>You can review this request. Only an authorized user can decide it.</T>
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
