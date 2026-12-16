import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { resolveThreadOpenRoute } from "~/lib/sideChatPane";
import { readThreadShell, useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { focusedThreadPopout } from "~/threadPopoutStore";
import { Button } from "../ui/button";
import { useOpenBotHome } from "./state";

export function useOpenBotThread() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        resolveThreadOpenRoute(ref, readThreadShell(ref), !!focusedThreadPopout()),
      ),
    });
}

export function useBotHomeNavigation(
  environmentId: EnvironmentId,
  bot: Bot | null,
  onError?: () => void,
) {
  const router = useRouter();
  const navigate = useOpenBotThread();
  const [error, setError] = useState(false);
  const guard = useOpenBotHome(environmentId, bot?.id ?? null);
  const existing = bot?.homeThreadId ? { environmentId, threadId: bot.homeThreadId } : null;
  const shell = useQuietThreadShell(existing);
  const canView = existing && shell && shell.deletedAt === null;
  return {
    error,
    busy: guard.busy,
    available: Boolean(canView) || (guard.allowed && (bot?.enabled ?? true)),
    async open(target = bot, stillCurrent = () => true) {
      setError(false);
      const location = router.state.location;
      if (canView && target?.id === bot?.id) {
        if (!stillCurrent()) return false;
        await navigate(existing);
        return true;
      }
      if (!guard.allowed || !target?.enabled) return;
      const result = await guard.open(target.id);
      if (router.state.location !== location || !stillCurrent()) return;
      if (result?._tag === "Success") {
        await navigate({ environmentId, threadId: result.value.threadId });
        return true;
      } else if (result?._tag === "Failure") {
        setError(true);
        onError?.();
      }
    },
  };
}

export function BotOpenChat({
  environmentId,
  bot,
  compact,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  compact?: boolean;
}) {
  const gt = useGT();
  const home = useBotHomeNavigation(environmentId, bot);
  return (
    <div className="min-w-0">
      <Button
        size={compact ? "sm-touch" : "default"}
        variant={compact ? "ghost" : "default"}
        disabled={home.busy || !home.available}
        aria-label={compact ? gt`Open direct chat with ${{ name: bot.name }}` : undefined}
        onClick={() => void home.open()}
      >
        {home.busy ? <T>Opening…</T> : compact ? <T>Direct chat</T> : <T>Open Home Chat</T>}
      </Button>
      {home.error && (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not open Home Chat. Try again.</T>
        </p>
      )}
    </div>
  );
}
