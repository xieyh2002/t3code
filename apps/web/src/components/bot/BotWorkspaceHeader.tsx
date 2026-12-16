import { useAtomValue } from "@effect/atom-react";
import type { Bot, BotThreadBinding, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  BrainIcon,
  EllipsisIcon,
  HistoryIcon,
  LockKeyholeIcon,
  LockKeyholeOpenIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react";
import { lazy, Suspense, useRef, useState, type ComponentProps } from "react";
import { cn } from "~/lib/utils";
import { ChatHeader } from "../chat/ChatHeader";
import { GuestShareIndicator } from "../chat/GuestShareControls";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { BotAvatar } from "./BotAvatar";
import { useBotHomeNavigation } from "./BotOpenChat";
import { botMemoryLabel, roleCopy } from "./copy";
import { botFeed, useBotSession, botThread, type BotTab } from "./state";

const Inspector = lazy(() => import("./BotInspectorSheet"));
const actions = [
  { tab: "memory", icon: BrainIcon },
  { tab: "runs", icon: HistoryIcon },
  { tab: "config", icon: Settings2Icon },
] as const;

type HeaderProps = ComponentProps<typeof ChatHeader>;

export function BotWorkspaceHeader(props: HeaderProps) {
  if (!props.isServerThread) return <ChatHeader {...props} />;
  return <ConnectedHeader {...props} />;
}

function ConnectedHeader(props: HeaderProps) {
  const refKey = { environmentId: props.activeThreadEnvironmentId, threadId: props.activeThreadId };
  const session = useBotSession(refKey.environmentId);
  return (
    <SessionHeader
      key={JSON.stringify([refKey.environmentId, session.identity, refKey.threadId])}
      {...props}
      refKey={refKey}
      readable={session.readable}
      online={session.online}
    />
  );
}

function SessionHeader({
  refKey,
  readable,
  online,
  ...props
}: HeaderProps & {
  refKey: ScopedThreadRef;
  readable: boolean;
  online: boolean;
}) {
  const match = useAtomValue(botThread(refKey));
  const hasFrame = useAtomValue(botFeed(refKey.environmentId), (feed) => feed !== null);
  const [lastVerified, setLastVerified] = useState(match);
  const verified = readable ? (match ?? (hasFrame ? null : lastVerified)) : null;
  if ((hasFrame || !readable) && verified !== lastVerified) setLastVerified(verified);
  if (!verified) return <ChatHeader {...props} />;
  return (
    <Workspace
      key={verified.bot.id}
      refKey={refKey}
      {...verified}
      {...props}
      onlineBinding={online && match !== null}
    />
  );
}

function Workspace({
  refKey,
  bot,
  binding,
  onlineBinding,
  ...props
}: HeaderProps & {
  refKey: ScopedThreadRef;
  bot: Bot;
  binding: BotThreadBinding;
  onlineBinding: boolean;
}) {
  const { activeThreadTitle, rightPanelOpen, onFindInThread } = props;
  const m = useMessages();
  const gt = useGT();
  const home = useBotHomeNavigation(refKey.environmentId, bot, () => {
    toastManager.add({ type: "error", title: gt`Could not open Home Chat. Try again.` });
  });
  const direct = binding.bindingKind === "home";
  const context = direct
    ? gt`Direct chat · Core memory is writable`
    : binding.bindingKind === "project_task"
      ? gt`Project task · Core memory is read-only`
      : gt`Delegated task · Core memory is read-only`;
  const Lock = direct ? LockKeyholeOpenIcon : LockKeyholeIcon;
  const labels = { memory: m(botMemoryLabel), runs: gt`Runs`, config: gt`Configuration` };
  const [inspector, setInspector] = useState<BotTab | null>(null);
  const compactTrigger = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function openInspector(tab: BotTab, node: HTMLButtonElement | null) {
    trigger.current = node;
    setInspector(tab);
  }
  return (
    <>
      {onlineBinding ? (
        <div
          data-bot-workspace-header
          className={cn(
            "@container/bot-header flex h-full min-w-0 flex-1 items-center",
            rightPanelOpen ? "pr-10" : "pr-24",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            {!direct && (
              <div className="shrink-0 [-webkit-app-region:no-drag]">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={home.busy || !home.available}
                  title={gt`Back to Home Chat`}
                  aria-label={gt`Back to Home Chat`}
                  onClick={() => void home.open()}
                >
                  <ArrowLeftIcon />
                  <span className="hidden @min-[680px]/bot-header:inline">
                    <T>Home Chat</T>
                  </span>
                </Button>
              </div>
            )}
            <BotAvatar bot={bot} environmentId={refKey.environmentId} size="header" />
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h2 className="min-w-0 truncate text-sm font-semibold @min-[360px]/bot-header:min-w-12">
                {bot.name}
              </h2>
              <div className="hidden shrink-0 @min-[440px]/bot-header:block">
                <Badge variant="outline" size="sm">
                  <span>{m(roleCopy[bot.role])}</span>
                </Badge>
              </div>
              <span
                className="flex items-center text-muted-foreground @min-[440px]/bot-header:hidden"
                aria-label={context}
              >
                <Lock aria-hidden="true" className="size-3.5 shrink-0" />
              </span>
              <SharedTooltipTrigger
                label={context}
                side="bottom"
                render={
                  <span
                    tabIndex={0}
                    className="hidden min-w-3.5 items-center gap-1 rounded-sm text-xs text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[680px]/bot-header:flex [-webkit-app-region:no-drag]"
                  />
                }
              >
                <Lock aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{context}</span>
              </SharedTooltipTrigger>
              <div className="hidden shrink-0 @min-[440px]/bot-header:block @min-[680px]/bot-header:hidden [-webkit-app-region:no-drag]">
                <Popover>
                  <PopoverTrigger
                    render={<Button variant="ghost" size="icon-xs" aria-label={context} />}
                  >
                    <Lock />
                  </PopoverTrigger>
                  <PopoverPopup align="start" padding="compact">
                    <PopoverTitle>{context}</PopoverTitle>
                  </PopoverPopup>
                </Popover>
              </div>
              {!direct && (
                <span className="hidden min-w-0 truncate text-xs text-muted-foreground @min-[840px]/bot-header:inline">
                  {activeThreadTitle}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
              <GuestShareIndicator threadRef={refKey} />
              <div className="hidden items-center gap-0.5 @min-[440px]/bot-header:flex">
                {actions.map(({ tab, icon: Icon }) => (
                  <Button
                    key={tab}
                    variant="ghost"
                    size="xs"
                    title={labels[tab]}
                    aria-label={labels[tab]}
                    onClick={(event) => openInspector(tab, event.currentTarget)}
                  >
                    <Icon />
                    <span className="hidden @min-[680px]/bot-header:inline">{labels[tab]}</span>
                  </Button>
                ))}
                {onFindInThread && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={gt`Find in thread`}
                    onClick={() => onFindInThread(refKey)}
                  >
                    <SearchIcon />
                  </Button>
                )}
              </div>
              <div className="@min-[440px]/bot-header:hidden">
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        ref={compactTrigger}
                        variant="ghost"
                        size="icon-xs"
                        aria-label={gt`Bot workspace actions`}
                        title={gt`Bot workspace actions`}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuGroup>
                      <MenuGroupLabel>{bot.name}</MenuGroupLabel>
                      <MenuGroupLabel>{m(roleCopy[bot.role])}</MenuGroupLabel>
                      <MenuGroupLabel>{context}</MenuGroupLabel>
                      {actions.map(({ tab, icon: Icon }) => (
                        <MenuItem
                          key={tab}
                          onClick={() => openInspector(tab, compactTrigger.current)}
                        >
                          <Icon />
                          {labels[tab]}
                        </MenuItem>
                      ))}
                      {onFindInThread && (
                        <MenuItem onClick={() => onFindInThread(refKey)}>
                          <SearchIcon />
                          <T>Find in thread</T>
                        </MenuItem>
                      )}
                    </MenuGroup>
                  </MenuPopup>
                </Menu>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <ChatHeader {...props} />
      )}
      {inspector && (
        <RenderErrorBoundary resetKeys={[refKey.environmentId, refKey.threadId]} fallback={null}>
          <Suspense fallback={null}>
            <Inspector
              refKey={refKey}
              bot={bot}
              initialTab={inspector}
              finalFocus={() => trigger.current}
              onClose={() => setInspector(null)}
            />
          </Suspense>
        </RenderErrorBoundary>
      )}
    </>
  );
}
