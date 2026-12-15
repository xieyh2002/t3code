import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, CrewId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { statusCopy } from "./copy";
import { CrewButton } from "./entry";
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
  if (!fresh || crew === null) return null;
  const { title, status, total, working } = crew;
  const summary =
    status === "active" && working > 0
      ? gt`Working ${{ working }} / ${{ total }}`
      : m(statusCopy[status]);
  return (
    <CrewButton
      threadRef={threadRef}
      working={working > 0}
      label={gt`Open Crew · ${{ title }} · ${{ summary }}`}
    />
  );
}
