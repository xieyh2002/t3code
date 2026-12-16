import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react";
import { lazy, memo, Suspense, type ComponentType, type ReactNode } from "react";
import { preloadChunk } from "~/lib/chunkReloadGuard";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { resolveThreadRouteRef } from "~/threadRoutes";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { useSidebarMobile } from "../ui/sidebar";
import { BotOverviewIcon } from "./BotIcons";
import { botTitle } from "./copy";
import { botEntryTarget, botThread, useBotEntries, useBotSession } from "./state";

export function useBotEntry() {
  const environments = useBotEntries();
  const primary = usePrimaryEnvironmentId();
  const current = useRouterState({
    select: ({ matches }) =>
      resolveThreadRouteRef(matches.at(-1)?.params ?? {})?.environmentId ?? null,
  });
  return {
    search: botEntryTarget(environments, current, primary),
    visible: environments.length === 0 || environments.some(({ supported }) => supported),
    count: environments.reduce((sum, { pending }) => sum + pending.length, 0),
  };
}

export function BotSidebarUtilityItem({
  Item,
}: {
  Item: ComponentType<{ icon: ReactNode; label: string; onClick: () => void }>;
}) {
  const navigate = useNavigate();
  const { setOpenMobile, isMobile } = useSidebarMobile();
  const { search, visible, count } = useBotEntry();
  const gt = useGT();
  const m = useMessages();
  if (!visible) return null;
  return (
    <Item
      icon={
        <>
          <BotOverviewIcon className="size-4" />
          {count > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-destructive ring-2 ring-sidebar"
            />
          )}
        </>
      }
      label={
        count
          ? gt`${plural(
              { count },
              {
                one: part`Bots, ${{ count }} deletion request pending`,
                other: part`Bots, ${{ count }} deletion requests pending`,
              },
            )}`
          : m(botTitle)
      }
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigate({ to: "/bots", search });
      }}
    />
  );
}

export function useBotPaletteAction(navigate: ReturnType<typeof useNavigate>, iconClass: string) {
  const { search, visible } = useBotEntry();
  const gt = useGT();
  return visible
    ? {
        kind: "action" as const,
        value: "action:bots",
        title: gt`Open Bots workbench`,
        searchTerms: [
          "bot",
          "bots",
          "secretary",
          "project assistant",
          "specialist",
          "memory",
          "approval",
          "秘书",
          "项目助手",
          "专家",
          "记忆",
          "审批",
        ],
        icon: <BotOverviewIcon className={iconClass} />,
        run: async () => {
          await navigate({ to: "/bots", search });
        },
      }
    : null;
}

const Banner = lazy(() => {
  const load = import("./BotThreadBanner");
  preloadChunk(() => load);
  return load.catch(() => ({ default: () => null }));
});

const ThreadApprovals = lazy(() => import("./BotThreadApprovals"));
type BannerMode = "identity" | "approval" | "embedded";

function ConnectedBanner({ refKey, mode }: { refKey: ScopedThreadRef; mode: BannerMode }) {
  const match = useAtomValue(botThread(refKey));
  const session = useBotSession(refKey.environmentId);
  if (!match || !session.online || !session.readable) return null;
  return (
    <RenderErrorBoundary resetKeys={[refKey.environmentId, refKey.threadId]} fallback={null}>
      <Suspense fallback={null}>
        {mode !== "approval" && <Banner refKey={refKey} {...match} />}
        {mode !== "identity" && (
          <ThreadApprovals
            key={JSON.stringify([session.identity, refKey.threadId, match.bot.id])}
            environmentId={refKey.environmentId}
            bot={match.bot}
          />
        )}
      </Suspense>
    </RenderErrorBoundary>
  );
}

export const BotThreadBannerSlot = memo(
  function BotThreadBannerSlot({
    refKey,
    mode = "identity",
  }: {
    refKey: ScopedThreadRef | null;
    mode?: BannerMode;
  }) {
    return refKey ? <ConnectedBanner refKey={refKey} mode={mode} /> : null;
  },
  (a, b) =>
    a.mode === b.mode &&
    a.refKey?.environmentId === b.refKey?.environmentId &&
    a.refKey?.threadId === b.refKey?.threadId,
);
