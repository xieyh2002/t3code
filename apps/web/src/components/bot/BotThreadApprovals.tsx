import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, useMessages } from "gt-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { BotDeleteApprovalBanner, type PendingDelete } from "./BotDeleteApprovalBanner";
import { BotDeleteDialog } from "./BotDeleteDialog";
import { deleteNoticeCopy } from "./copy";
import { botFeed, pendingBotApprovals, type DeleteNotice } from "./state";

export default function BotThreadApprovals({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const label = useEnvironment(environmentId)?.label ?? environmentId;
  const pending = useAtomValue(botFeed(environmentId), (feed) => feed?.approvals);
  const relevant =
    pending &&
    [...pending.values()].some(
      ({ targetBotId }) => bot.role === "secretary" || targetBotId === bot.id,
    );
  const query = useEnvironmentQuery(relevant ? pendingBotApprovals(environmentId) : null, m);
  const [target, setTarget] = useState<PendingDelete | null>(null);
  if (!relevant && !target) return null;
  const approvals = (query.data ?? [])
    .filter(
      ({ approval }) =>
        pending?.has(approval.id) &&
        approval.status === "pending" &&
        (bot.role === "secretary" || approval.targetBotId === bot.id),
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

  function onResult(chosen: PendingDelete, notice: DeleteNotice) {
    toastManager.add({ title: m(deleteNoticeCopy(notice)) });
    if (notice.result !== "rejected" && chosen.bot.id === bot.id) {
      void navigate({ to: "/bots", search: { env: environmentId, list: true } });
    }
  }

  return (
    <>
      {relevant && query.error && (
        <div className="flex items-center gap-2 px-3 py-1 text-sm" role="status">
          <span>{query.error}</span>
          <Button size="xs" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      <BotDeleteApprovalBanner
        environmentId={environmentId}
        environmentName={label}
        approvals={approvals}
        active={undefined}
        onPick={() => undefined}
        onConfirm={setTarget}
        onReview={(chosen) => {
          void navigate({
            to: "/bots",
            search: { env: environmentId, approval: chosen.approvalId },
          });
        }}
        onResult={onResult}
      />
      {target && (
        <BotDeleteDialog
          key={target.approvalId}
          environmentId={environmentId}
          environmentName={label}
          target={target}
          dirty={false}
          valid={approvals.some(({ approvalId }) => approvalId === target.approvalId)}
          onResult={(notice) => onResult(target, notice)}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  );
}
