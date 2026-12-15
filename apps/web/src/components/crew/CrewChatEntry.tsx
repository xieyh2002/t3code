import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, CrewId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { Button } from "../ui/button";
import { statusCopy } from "./copy";
import { crewTitle, openCrew } from "./entry";
import { useFreshCrewSnapshot, useCrewOnline } from "./hooks";
import { snapshotToken, crewEntrySummary, crewLive } from "./state";

type EntryProps = {
  threadRef: ScopedThreadRef;
  crewId: CrewId;
};

export default function CrewChatEntry({ threadRef, crewId }: EntryProps) {
  const live = crewLive(threadRef, crewId);
  const online = useCrewOnline(threadRef.environmentId);
  const token = useAtomValue(live, snapshotToken);
  const fresh = useFreshCrewSnapshot(online, token);
  const crew = useAtomValue(crewEntrySummary(threadRef, crewId));
  const gt = useGT();
  const m = useMessages();
  const active = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "crew",
  );
  if (!fresh || crew === null) return null;
  const { title, status, total, working } = crew;
  const summary =
    status === "active" && working > 0
      ? gt`Working ${{ working }} / ${{ total }}`
      : m(statusCopy[status]);
  return (
    <Button
      variant="ghost"
      size="sm"
      title={gt`Open Crew`}
      aria-label={gt`Open Crew · ${{ title }} · ${{ summary }}`}
      aria-pressed={active}
      onClick={() =>
        active ? useRightPanelStore.getState().closeSurface(threadRef, "crew") : openCrew(threadRef)
      }
    >
      {m(crewTitle)}
    </Button>
  );
}
