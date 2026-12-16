import { useAtomValue } from "@effect/atom-react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Bot, BotMemoryFile, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { useProjects } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { toastManager } from "../ui/toast";
import { BotAvatar } from "./BotAvatar";
import { BotDeleteDialog } from "./BotDeleteDialog";
import { BotDraftGuard } from "./BotDraftGuard";
import { BotWorkbenchTabs } from "./BotWorkbenchTabs";
import { deleteNoticeCopy } from "./copy";
import {
  botDetail,
  botDirectory,
  botFeed,
  createBotWorkbench,
  useBotDrafts,
  useBotSession,
  type BotSearch,
  type BotTab,
  type DeleteTarget,
} from "./state";

export default function BotInspectorSheet({
  refKey,
  bot,
  initialTab,
  finalFocus,
  onClose,
}: {
  refKey: ScopedThreadRef;
  bot: Bot;
  initialTab: BotTab;
  finalFocus: () => HTMLElement | null;
  onClose: () => void;
}) {
  const { environmentId } = refKey;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const environment = useEnvironment(environmentId);
  const session = useBotSession(environmentId);
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState(initialTab);
  const [file, setFile] = useState<BotMemoryFile>("core_memory");
  const [workbench] = useState(createBotWorkbench);
  const [confirmClose, setConfirmClose] = useState(false);
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const drafts = useBotDrafts(workbench);
  const detail = useEnvironmentQuery(botDetail(environmentId, bot.id), m);
  const directory = useEnvironmentQuery(tab === "memory" ? null : botDirectory(environmentId), m);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.isScratch,
  );
  const approval = useAtomValue(botFeed(environmentId), (feed) =>
    feed
      ? [...feed.approvals.values()].find(({ targetBotId }) => targetBotId === bot.id)
      : undefined,
  );
  const selected =
    detail.data?.kind === "bot" && detail.data.bot.id === bot.id ? detail.data : null;
  const blocker = useBlocker({
    withResolver: true,
    enableBeforeUnload: drafts.dirty,
    shouldBlockFn: ({ current, next }) =>
      drafts.dirty && (current.pathname !== next.pathname || current.routeId !== next.routeId),
  });

  function goWorkbench(search: BotSearch) {
    void navigate({ to: "/bots", search: { env: environmentId, bot: bot.id, ...search } });
  }

  if (!session.readable) return null;
  return (
    <>
      <Sheet
        open={open}
        onOpenChangeComplete={(next) => {
          if (!next) onClose();
        }}
        onOpenChange={(open, event) => {
          if (open) return;
          if (event.reason === "escape-key" && event.event.repeat) {
            event.cancel();
            return;
          }
          if (drafts.dirty) setConfirmClose(true);
          else setOpen(false);
        }}
      >
        <SheetPopup
          side="right"
          finalFocus={finalFocus}
          className="w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
        >
          <SheetHeader>
            <div className="flex min-w-0 items-center gap-2 pe-7">
              <BotAvatar
                bot={selected?.bot ?? bot}
                environmentId={environmentId}
                size="title"
                surface="popover"
              />
              <SheetTitle>
                <span className="break-words">{bot.name}</span>
              </SheetTitle>
            </div>
            <div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => goWorkbench({ tab, ...(tab === "memory" ? { file } : {}) })}
              >
                <ExternalLinkIcon />
                <T>Open full workbench</T>
              </Button>
            </div>
          </SheetHeader>
          {!session.online && (
            <p role="status" className="px-3 text-sm text-muted-foreground">
              <T>This environment is offline. Changes cannot be saved.</T>
            </p>
          )}
          {selected ? (
            <BotWorkbenchTabs
              environmentId={environmentId}
              detail={selected}
              entries={directory.data ?? []}
              projects={projects}
              tab={tab}
              file={file}
              workbench={workbench}
              onTab={(next, document) => {
                setTab(next);
                if (document) setFile(document);
              }}
              onDelete={() => setTarget({ bot: selected.bot, impact: selected.deleteImpact })}
              onApproval={() => {
                if (approval) goWorkbench({ approval: approval.id });
              }}
            />
          ) : (
            <div className="grid gap-2 px-3 py-2">
              <p role="status">{detail.error ?? gt`Loading Bot details…`}</p>
              {detail.error && (
                <Button variant="outline" size="xs" onClick={detail.refresh}>
                  <T>Retry</T>
                </Button>
              )}
            </div>
          )}
        </SheetPopup>
      </Sheet>
      <BotDraftGuard
        environmentId={environmentId}
        bot={selected?.bot ?? bot}
        workbench={workbench}
        open={confirmClose || blocker.status === "blocked"}
        onStay={() => {
          setConfirmClose(false);
          blocker.reset?.();
        }}
        onLeave={() => {
          setConfirmClose(false);
          if (blocker.status === "blocked") blocker.proceed?.();
          else setOpen(false);
        }}
      />
      {target && (
        <BotDeleteDialog
          environmentId={environmentId}
          environmentName={environment?.label ?? environmentId}
          target={target}
          valid={session.online && !!selected && !approval && !selected.pendingApprovalCount}
          dirty={drafts.dirty}
          onClose={() => setTarget(null)}
          onResult={(notice) => {
            toastManager.add({ title: m(deleteNoticeCopy(notice)) });
            if (notice.result === "rejected") return;
            drafts.clear();
            onClose();
            void navigate({
              to: "/bots",
              search: { env: environmentId, list: true },
              ignoreBlocker: true,
            });
          }}
        />
      )}
    </>
  );
}
