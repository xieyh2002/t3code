import {
  type MessageId,
  type ThreadId,
  type Crew,
  type CrewId,
  type CrewMember,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as CrewStore from "./CrewStore.ts";

export type CrewParticipant =
  | { readonly kind: "coordinator"; readonly crew: Crew }
  | { readonly kind: "member"; readonly crew: Crew; readonly member: CrewMember };

export interface CrewRegistryShape {
  readonly isParticipant: (threadId: ThreadId) => boolean;
  readonly resolve: (threadId: ThreadId) => CrewParticipant | null;
  readonly trackCrew: (crew: Crew) => void;
  readonly updateCrew: (crew: Crew) => void;
  readonly trackMember: (member: CrewMember) => void;
  readonly updateMember: (member: CrewMember) => void;
  readonly untrackThread: (threadId: ThreadId) => void;
  readonly memberByThread: (
    threadId: ThreadId,
  ) => { readonly crew: Crew; readonly member: CrewMember } | undefined;
  readonly getCrew: (crewId: CrewId) => Crew | null;
  readonly coordinatorThread: (crewId: CrewId) => ThreadId | null;
  readonly markAwaiting: (threadId: ThreadId, seq: number, messageId: MessageId) => () => boolean;
  readonly wakeSeq: (threadId: ThreadId) => number | undefined;
  readonly takeAwaiting: (threadId: ThreadId, messageId?: MessageId) => boolean;
  readonly clear: () => void;
}

export const makeRegistry = (): CrewRegistryShape => {
  const coordinated = new Map<ThreadId, Crew>();
  const members = new Map<ThreadId, { crew: Crew; member: CrewMember }>();
  const crews = new Map<CrewId, Crew>();
  const awaiting = new Map<ThreadId, Set<{ seq: number; messageId: MessageId }>>();
  const activeSeq = new Map<ThreadId, number>();

  const trackCrew = (crew: Crew) => {
    crews.set(crew.id, crew);
    coordinated.set(crew.parentThreadId, crew);
    for (const [threadId, entry] of members) {
      if (entry.crew.id === crew.id) members.set(threadId, { ...entry, crew });
    }
  };

  const trackMember = (member: CrewMember) => {
    const crew = crews.get(member.crewId);
    if (member.childThreadId === null || crew === undefined) return;
    if (member.status === "killed") {
      untrackThread(member.childThreadId);
      return;
    }
    if (member.status === "waiting") activeSeq.delete(member.childThreadId);
    members.set(member.childThreadId, { crew, member });
  };

  const untrackThread = (threadId: ThreadId) => {
    awaiting.delete(threadId);
    activeSeq.delete(threadId);
    coordinated.delete(threadId);
    members.delete(threadId);
  };

  return {
    isParticipant: (threadId) => coordinated.has(threadId) || members.has(threadId),
    resolve: (threadId) => {
      const coordinator = coordinated.get(threadId);
      if (coordinator !== undefined) return { kind: "coordinator", crew: coordinator };
      const entry = members.get(threadId);
      return entry === undefined
        ? null
        : { kind: "member", crew: entry.crew, member: entry.member };
    },
    trackCrew,
    updateCrew: trackCrew,
    trackMember,
    updateMember: (member) => {
      for (const [threadId, entry] of members) {
        if (entry.member.id === member.id) members.delete(threadId);
      }
      trackMember(member);
    },
    untrackThread,
    memberByThread: (threadId) => members.get(threadId),
    getCrew: (crewId) => crews.get(crewId) ?? null,
    coordinatorThread: (crewId) => crews.get(crewId)?.parentThreadId ?? null,
    markAwaiting: (threadId, seq, messageId) => {
      const queue = awaiting.get(threadId) ?? new Set<{ seq: number; messageId: MessageId }>();
      const token = { seq, messageId };
      queue.add(token);
      awaiting.set(threadId, queue);
      return () => {
        const removed = queue.delete(token);
        if (!queue.size && awaiting.get(threadId) === queue) awaiting.delete(threadId);
        return removed;
      };
    },
    takeAwaiting: (threadId, messageId) => {
      const queue = awaiting.get(threadId);
      const token =
        queue &&
        Array.from(queue).find((entry) => messageId === undefined || entry.messageId === messageId);
      if (!queue || !token) {
        activeSeq.delete(threadId);
        return false;
      }
      queue.delete(token);
      if (!queue.size) awaiting.delete(threadId);
      activeSeq.set(threadId, token.seq);
      return true;
    },
    wakeSeq: (threadId) => activeSeq.get(threadId),
    clear: () => {
      coordinated.clear();
      members.clear();
      crews.clear();
      awaiting.clear();
      activeSeq.clear();
    },
  };
};

/** The process-wide index `enabledWhen` reads synchronously; the layer serves this same instance. */
export const shared: CrewRegistryShape = makeRegistry();

/** Rebuilds the in-memory index from `crew.sqlite` once at startup. */
export const loadParticipants = Effect.fn("CrewRegistry.load")(function* (
  registry: CrewRegistryShape,
  store: CrewStore.CrewStore["Service"],
) {
  const all = yield* store.listCrews({});
  for (const crew of all) {
    if (crew.status !== "active" && crew.status !== "paused") continue;
    registry.trackCrew(crew);
    const roster = yield* store.listMembers(crew.id);
    for (const member of roster) {
      if (member.status !== "killed") registry.trackMember(member);
    }
  }
});

export class CrewRegistry extends Context.Service<CrewRegistry, CrewRegistryShape>()(
  "t3/crew/CrewRegistry",
) {}

export const layer = Layer.mergeAll(
  Layer.succeed(CrewRegistry, shared),
  Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => shared.clear()))),
);
