import {
  type MessageId,
  type ThreadId,
  type Swarm,
  type SwarmId,
  type SwarmMember,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SwarmStore from "./SwarmStore.ts";

export type SwarmParticipant =
  | { readonly kind: "coordinator"; readonly swarm: Swarm }
  | { readonly kind: "member"; readonly swarm: Swarm; readonly member: SwarmMember };

export interface SwarmRegistryShape {
  readonly isParticipant: (threadId: ThreadId) => boolean;
  readonly resolve: (threadId: ThreadId) => SwarmParticipant | null;
  readonly trackSwarm: (swarm: Swarm) => void;
  readonly updateSwarm: (swarm: Swarm) => void;
  readonly trackMember: (member: SwarmMember) => void;
  readonly updateMember: (member: SwarmMember) => void;
  readonly untrackThread: (threadId: ThreadId) => void;
  readonly memberByThread: (
    threadId: ThreadId,
  ) => { readonly swarm: Swarm; readonly member: SwarmMember } | undefined;
  readonly getSwarm: (swarmId: SwarmId) => Swarm | null;
  readonly coordinatorThread: (swarmId: SwarmId) => ThreadId | null;
  readonly markAwaiting: (threadId: ThreadId, seq: number, messageId: MessageId) => () => boolean;
  readonly wakeSeq: (threadId: ThreadId) => number | undefined;
  readonly takeAwaiting: (threadId: ThreadId, messageId?: MessageId) => boolean;
  readonly clear: () => void;
}

export const makeRegistry = (): SwarmRegistryShape => {
  const coordinated = new Map<ThreadId, Swarm>();
  const members = new Map<ThreadId, { swarm: Swarm; member: SwarmMember }>();
  const swarms = new Map<SwarmId, Swarm>();
  const awaiting = new Map<ThreadId, Set<{ seq: number; messageId: MessageId }>>();
  const activeSeq = new Map<ThreadId, number>();

  const trackSwarm = (swarm: Swarm) => {
    swarms.set(swarm.id, swarm);
    coordinated.set(swarm.parentThreadId, swarm);
    for (const [threadId, entry] of members) {
      if (entry.swarm.id === swarm.id) members.set(threadId, { ...entry, swarm });
    }
  };

  const trackMember = (member: SwarmMember) => {
    const swarm = swarms.get(member.swarmId);
    if (member.childThreadId === null || swarm === undefined) return;
    if (member.status === "killed") {
      untrackThread(member.childThreadId);
      return;
    }
    if (member.status === "waiting") activeSeq.delete(member.childThreadId);
    members.set(member.childThreadId, { swarm, member });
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
      if (coordinator !== undefined) return { kind: "coordinator", swarm: coordinator };
      const entry = members.get(threadId);
      return entry === undefined
        ? null
        : { kind: "member", swarm: entry.swarm, member: entry.member };
    },
    trackSwarm,
    updateSwarm: trackSwarm,
    trackMember,
    updateMember: (member) => {
      for (const [threadId, entry] of members) {
        if (entry.member.id === member.id) members.delete(threadId);
      }
      trackMember(member);
    },
    untrackThread,
    memberByThread: (threadId) => members.get(threadId),
    getSwarm: (swarmId) => swarms.get(swarmId) ?? null,
    coordinatorThread: (swarmId) => swarms.get(swarmId)?.parentThreadId ?? null,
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
      swarms.clear();
      awaiting.clear();
      activeSeq.clear();
    },
  };
};

/** The process-wide index `enabledWhen` reads synchronously; the layer serves this same instance. */
export const shared: SwarmRegistryShape = makeRegistry();

/** Rebuilds the in-memory index from `swarm.sqlite` once at startup. */
export const loadParticipants = Effect.fn("SwarmRegistry.load")(function* (
  registry: SwarmRegistryShape,
  store: SwarmStore.SwarmStore["Service"],
) {
  const all = yield* store.listSwarms({});
  for (const swarm of all) {
    if (swarm.status !== "active" && swarm.status !== "paused") continue;
    registry.trackSwarm(swarm);
    const roster = yield* store.listMembers(swarm.id);
    for (const member of roster) {
      if (member.status !== "killed") registry.trackMember(member);
    }
  }
});

export class SwarmRegistry extends Context.Service<SwarmRegistry, SwarmRegistryShape>()(
  "t3/swarm/SwarmRegistry",
) {}

export const layer = Layer.mergeAll(
  Layer.succeed(SwarmRegistry, shared),
  Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => shared.clear()))),
);
