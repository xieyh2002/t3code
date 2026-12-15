import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope, type ScopedThreadRef } from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { lazy, memo, Suspense } from "react";

import { preloadChunk, trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentScope } from "~/state/session";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { useCrewList, useCrewOnline } from "./hooks";
import { crewChatEntry } from "./loadCrewChatEntry";
import { crewCapabilities, crewSession } from "./state";
import { CrewIcon } from "./CrewIcons";

export const crewTitle = msg("Crew");
export const crewShow = msg("Show Crew");
export { CrewIcon } from "./CrewIcons";

export function openCrew(threadRef: ScopedThreadRef) {
  useRightPanelStore.getState().open(threadRef, "crew");
}

export function crewMenuActions(onClick: (() => void) | undefined) {
  return onClick
    ? [
        {
          label: crewTitle,
          description: msg("View goals, shared messages, and members."),
          icon: CrewIcon,
          shortcut: "W",
          available: true,
          disabledReason: "",
          onClick,
        },
      ]
    : [];
}

const loadCrew = () =>
  trackRequiredChunkLoad(() => import("./index").then(({ CrewPanel }) => ({ default: CrewPanel })));
const Panel = lazy(loadCrew);
const Badge = lazy(() =>
  trackRequiredChunkLoad(() =>
    import("./index").then(({ CrewTabBadge }) => ({ default: CrewTabBadge })),
  ),
);

export function CrewSurfaceSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <Suspense
      fallback={
        <p className="p-3 text-sm text-muted-foreground">
          <T>Loading Crew…</T>
        </p>
      }
    >
      <Panel threadRef={threadRef} />
    </Suspense>
  );
}

export function CrewBadgeSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <Suspense fallback={null}>
      <Badge threadRef={threadRef} />
    </Suspense>
  );
}

const ChatEntry = lazy(() =>
  trackRequiredChunkLoad(() => {
    const load = crewChatEntry.load();
    // Discovery is automatic. Classify this import's failure as optional before Vite can reload chat.
    preloadChunk(() => load);
    return load.catch(() => ({ default: () => null }));
  }),
);

function CrewEntrySlot({ environmentId, threadId }: ScopedThreadRef) {
  const online = useCrewOnline(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const session = useAtomValue(crewSession(environmentId));
  const flags = useAtomValue(crewCapabilities(environmentId));
  return online && allowed && !session.removed && !flags.subscribeUnsupported ? (
    <DiscoveredCrewEntry threadRef={{ environmentId, threadId }} />
  ) : null;
}

function DiscoveredCrewEntry({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { current, query } = useCrewList(threadRef);
  if (!current || !query.isSuccess) return null;
  return (
    <RenderErrorBoundary resetKeys={[threadRef.environmentId, current.id]} fallback={null}>
      <Suspense fallback={null}>
        <ChatEntry threadRef={threadRef} crewId={current.id} />
      </Suspense>
    </RenderErrorBoundary>
  );
}

export const CrewHeaderSlot = memo(
  function CrewHeaderSlot({ refKey }: { refKey: ScopedThreadRef | null }) {
    return refKey === null ? null : <CrewEntrySlot {...refKey} />;
  },
  (previous, next) =>
    previous.refKey?.environmentId === next.refKey?.environmentId &&
    previous.refKey?.threadId === next.refKey?.threadId,
);
