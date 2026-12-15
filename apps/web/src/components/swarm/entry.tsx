import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { lazy, Suspense } from "react";

import { trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { useRightPanelStore } from "~/rightPanelStore";

import { SwarmIcon } from "./SwarmIcons";

export const swarmTitle = msg("Swarm");
export const swarmShow = msg("Show Swarm");
export { SwarmIcon } from "./SwarmIcons";

export function openSwarm(threadRef: ScopedThreadRef) {
  useRightPanelStore.getState().open(threadRef, "swarm");
}

export function swarmMenuActions(onClick: (() => void) | undefined) {
  return onClick
    ? [
        {
          label: swarmTitle,
          description: msg("View goals, shared messages, and members."),
          icon: SwarmIcon,
          shortcut: "W",
          available: true,
          disabledReason: "",
          onClick,
        },
      ]
    : [];
}

const loadSwarm = () => trackRequiredChunkLoad(() => import("./index"));
const Panel = lazy(loadSwarm);
const Badge = lazy(() =>
  trackRequiredChunkLoad(() =>
    import("./index").then(({ SwarmTabBadge }) => ({ default: SwarmTabBadge })),
  ),
);

export function SwarmSurfaceSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <Suspense
      fallback={
        <p className="p-3 text-sm text-muted-foreground">
          <T>Loading Swarm…</T>
        </p>
      }
    >
      <Panel threadRef={threadRef} />
    </Suspense>
  );
}

export function SwarmBadgeSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <Suspense fallback={null}>
      <Badge threadRef={threadRef} />
    </Suspense>
  );
}
