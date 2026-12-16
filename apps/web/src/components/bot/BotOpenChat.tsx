import { useNavigate } from "@tanstack/react-router";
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
  const [error, setError] = useState(false);
  const open = useOpenBotThread();
  const guard = useOpenBotHome(environmentId, bot.id);
  const busy = guard.busy;
  const existing = bot.homeThreadId ? { environmentId, threadId: bot.homeThreadId } : null;
  const shell = useQuietThreadShell(existing);
  const canView = existing && shell && shell.deletedAt === null;
  return (
    <div className="min-w-0">
      <Button
        size={compact ? "sm-touch" : "default"}
        variant={compact ? "ghost" : "default"}
        disabled={busy || (!guard.allowed && !canView) || (!bot.enabled && !canView)}
        aria-label={compact ? gt`Open direct chat with ${{ name: bot.name }}` : undefined}
        onClick={async () => {
          setError(false);
          if ((!guard.allowed || !bot.enabled) && canView) {
            await open(existing);
            return;
          }
          const result = await guard.open();
          if (result?._tag === "Success")
            await open({ environmentId, threadId: result.value.threadId });
          else if (result?._tag === "Failure") setError(true);
        }}
      >
        {busy ? <T>Opening…</T> : compact ? <T>Direct chat</T> : <T>Open Home Chat</T>}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not open Home Chat. Try again.</T>
        </p>
      )}
    </div>
  );
}
