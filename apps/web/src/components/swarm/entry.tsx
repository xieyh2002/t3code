import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope, type ScopedThreadRef } from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { lazy, memo, Suspense } from "react";

import { preloadChunk, trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentScope } from "~/state/session";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { useSwarmList, useSwarmOnline } from "./hooks";
import { swarmChatEntry } from "./loadSwarmChatEntry";
import { swarmCapabilities, swarmSession } from "./state";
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

const ChatEntry = lazy(() =>
  trackRequiredChunkLoad(() => {
    const load = swarmChatEntry.load();
    // Discovery is automatic. Classify this import's failure as optional before Vite can reload chat.
    preloadChunk(() => load);
    return load.catch(() => ({ default: () => null }));
  }),
);

type Placement = "footer" | "bar";

function SwarmEntrySlot({
  environmentId,
  threadId,
  placement,
}: ScopedThreadRef & { placement: Placement }) {
  const online = useSwarmOnline(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const session = useAtomValue(swarmSession(environmentId));
  const flags = useAtomValue(swarmCapabilities(environmentId));
  return online && allowed && !session.removed && !flags.subscribeUnsupported ? (
    <DiscoveredSwarmEntry threadRef={{ environmentId, threadId }} placement={placement} />
  ) : null;
}

function DiscoveredSwarmEntry({
  threadRef,
  placement,
}: {
  threadRef: ScopedThreadRef;
  placement: Placement;
}) {
  const { current, query } = useSwarmList(threadRef);
  if (!current || !query.isSuccess) return null;
  return (
    <RenderErrorBoundary resetKeys={[threadRef.environmentId, current.id]} fallback={null}>
      <Suspense fallback={null}>
        <ChatEntry threadRef={threadRef} swarmId={current.id} placement={placement} />
      </Suspense>
    </RenderErrorBoundary>
  );
}

const SwarmEntryFooterSlot = memo(
  function SwarmEntryFooterSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
    return <SwarmEntrySlot {...threadRef} placement="footer" />;
  },
  (previous, next) =>
    previous.threadRef.environmentId === next.threadRef.environmentId &&
    previous.threadRef.threadId === next.threadRef.threadId,
);

export function swarmFooter(threadRef: ScopedThreadRef | null) {
  return threadRef === null ? null : <SwarmEntryFooterSlot threadRef={threadRef} />;
}

export const SwarmEntryBarSlot = memo(
  function SwarmEntryBarSlot({ refKey }: { refKey: ScopedThreadRef | null }) {
    return refKey === null ? null : <SwarmEntrySlot {...refKey} placement="bar" />;
  },
  (previous, next) =>
    previous.refKey?.environmentId === next.refKey?.environmentId &&
    previous.refKey?.threadId === next.refKey?.threadId,
);
