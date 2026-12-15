import {
  CommandId,
  MessageId,
  type Swarm,
  SwarmFailure,
  type SwarmId,
  type SwarmMember,
  type SwarmMemberId,
  type SwarmMessage,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as Layer from "effect/Layer";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmWakePrompt from "./SwarmWakePrompt.ts";

const WAKE_PAGE_SIZE = 200;

interface AddressedWake {
  readonly messages: ReadonlyArray<SwarmMessage>;
  readonly afterSeq: number;
  readonly maxSeq: number;
}

export class SwarmWakes extends Context.Service<
  SwarmWakes,
  {
    readonly withMemberTurnLock: <A, E, R>(
      id: SwarmMemberId,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly wake: (input: {
      readonly swarm: Swarm;
      readonly member: SwarmMember;
      readonly mode: "queue" | "steer";
      readonly commitTurn: () => void;
    }) => Effect.Effect<
      { readonly delivery: "started" | "queued" | "steered" | "restarted" },
      SwarmFailure
    >;
    readonly deliverWake: (input: {
      readonly swarmId: string;
      readonly memberName: string;
      readonly commitTurn: () => void;
    }) => Effect.Effect<void>;
  }
>()("t3/swarm/SwarmWakes") {}

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const registry = yield* SwarmRegistry.SwarmRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* SwarmEvents.SwarmEvents;

  const locks = new Map<SwarmMemberId, { semaphore: Semaphore.Semaphore; users: number }>();
  const withMemberTurnLock: SwarmWakes["Service"]["withMemberTurnLock"] = (id, effect) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const lock = locks.get(id) ?? { semaphore: Semaphore.makeUnsafe(1), users: 0 };
        lock.users++;
        locks.set(id, lock);
        return lock;
      }),
      (lock) => lock.semaphore.withPermits(1)(effect),
      (lock) =>
        Effect.sync(() => {
          if (--lock.users === 0) locks.delete(id);
        }),
    );

  const readThrough = Effect.fn("SwarmWakes.readThrough")(function* (
    swarmId: SwarmId,
    afterSeq: number,
    targetSeq: number,
  ) {
    const collected: Array<SwarmMessage> = [];
    let cursor = afterSeq;
    while (cursor < targetSeq) {
      const page = yield* store.readMessages({
        swarmId,
        afterSeq: cursor,
        limit: WAKE_PAGE_SIZE,
      });
      if (page.length === 0) break;
      collected.push(...page.filter((message) => message.seq <= targetSeq));
      const last = page.at(-1);
      if (last === undefined || last.seq <= cursor) break;
      cursor = last.seq;
    }
    return collected;
  });

  const addressedTo = (
    messages: ReadonlyArray<SwarmMessage>,
    member: SwarmMember,
  ): ReadonlyArray<SwarmMessage> =>
    messages.filter(
      (message) =>
        !message.autoMirrored &&
        message.sender !== member.name &&
        (message.mentions.includes(member.name) || message.mentions.includes("all")),
    );

  const collectAddressed = Effect.fn("SwarmWakes.collectAddressed")(function* (
    swarmId: SwarmId,
    member: SwarmMember,
    targetSeq: number,
  ) {
    const readSeq = yield* store.memberBoardCursor(member.id);
    const deliveredSeq = yield* store.memberLastDelivered(member.id);
    const afterSeq = Math.max(readSeq, deliveredSeq);
    const messages = yield* readThrough(swarmId, afterSeq, targetSeq);
    return { messages: addressedTo(messages, member), afterSeq, maxSeq: targetSeq };
  });

  const buildText = (swarm: Swarm, wake: AddressedWake): string =>
    SwarmWakePrompt.wake({
      title: swarm.title,
      count: wake.messages.length,
      minSeq: wake.messages[0]?.seq ?? wake.afterSeq,
      maxSeq: wake.maxSeq,
      senders:
        wake.messages.length === 0
          ? ["coordinator"]
          : [...new Set(wake.messages.map((message) => message.sender))],
      cursor: wake.afterSeq,
    });

  const sendAndMarkWorking = (input: {
    readonly swarm: Swarm;
    readonly member: SwarmMember;
    readonly threadId: ThreadId;
    readonly text: string;
    readonly mode: "queue" | "steer";
    readonly commitTurn: () => void;
    readonly seq: number;
  }) => {
    const current = registry.memberByThread(input.threadId);
    if (current !== undefined && current.member.status === "killed") {
      return Effect.fail(
        new SwarmFailure({ code: "not_member", message: "成员已被结束，无法投递。" }),
      );
    }
    const messageId = MessageId.make(
      `swarm-wake-message-${input.swarm.id}-${input.member.id}-${input.seq}`,
    );
    const rollback = registry.markAwaiting(input.threadId, input.seq, messageId);
    return Effect.uninterruptibleMask((restore) =>
      threads
        .sendToThread({
          projectId: input.swarm.projectId,
          commandId: CommandId.make(`swarm-wake-${input.swarm.id}-${input.member.id}-${input.seq}`),
          threadId: input.threadId,
          messageId,
          text: input.text,
          attachments: [],
          mode: input.mode,
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(
          restore,
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (Exit.isSuccess(exit) || !rollback()) input.commitTurn();
            }),
          ),
          Effect.mapError(
            (cause) =>
              new SwarmFailure({
                code: "member_busy",
                message: `无法向成员 ${input.member.name} 投递唤醒。`,
                cause,
              }),
          ),
          Effect.tap(() => markWorking(input.member, input.seq)),
        ),
    );
  };

  const markWorking = Effect.fn("SwarmWakes.markWorking")(function* (
    member: SwarmMember,
    deliveredSeq: number,
  ) {
    yield* store.updateMember({
      memberId: member.id,
      status: "working",
      lastDeliveredSeq: deliveredSeq,
      lastActiveAt: yield* DateTime.now,
    });
    const roster = yield* store.listMembers(member.swarmId);
    const next = roster.find((candidate) => candidate.id === member.id);
    if (next !== undefined) {
      registry.updateMember(next);
      yield* events.publish({ type: "member.updated", member: next });
    }
  });

  const wake = Effect.fn("SwarmWakes.wake")(function* (input: {
    readonly swarm: Swarm;
    readonly member: SwarmMember;
    readonly mode: "queue" | "steer";
    readonly commitTurn: () => void;
  }) {
    return yield* withMemberTurnLock(
      input.member.id,
      Effect.gen(function* () {
        const swarm = yield* store.getSwarm(input.swarm.id);
        const member = (yield* store.listMembers(input.swarm.id)).find(
          (candidate) => candidate.id === input.member.id && candidate.status !== "killed",
        );
        if (!member)
          return yield* new SwarmFailure({ code: "not_found", message: "成员已结束，无法唤醒。" });
        if (swarm?.status !== "active") {
          return yield* new SwarmFailure({
            code: "swarm_halted",
            message: "Swarm 已暂停或结束，无法唤醒成员。",
          });
        }
        if (member.childThreadId === null) {
          return yield* new SwarmFailure({ code: "not_found", message: "成员线程尚未创建。" });
        }
        const targetSeq = yield* store.latestMessageSeq(swarm.id);
        const addressed = yield* collectAddressed(swarm.id, member, targetSeq);
        const result = yield* sendAndMarkWorking({
          swarm,
          member,
          threadId: member.childThreadId,
          text: buildText(swarm, addressed),
          mode: member.status === "working" ? "queue" : input.mode,
          seq: addressed.maxSeq,
          commitTurn: input.commitTurn,
        });
        return { delivery: result.delivery };
      }),
    );
  });

  const deliverWakeImpl = Effect.fn("SwarmWakes.deliverWake")(function* (input: {
    readonly swarmId: string;
    readonly memberName: string;
    readonly commitTurn: () => void;
  }) {
    const swarm = yield* store.getSwarm(input.swarmId as SwarmId);
    if (swarm === null || swarm.status !== "active") return;
    if (input.memberName === "coordinator") {
      const targetSeq = yield* store.latestMessageSeq(swarm.id);

      const cursor = yield* store.coordinatorCursor(swarm.id);
      const messages = (yield* readThrough(swarm.id, cursor, targetSeq)).filter(
        (message) =>
          !message.autoMirrored &&
          message.sender !== "coordinator" &&
          (message.mentions.includes("coordinator") || message.mentions.includes("all")),
      );
      const last = messages.at(-1);
      if (!last || (yield* store.getSwarm(swarm.id))?.status !== "active") return;
      yield* threads.sendToThread({
        projectId: swarm.projectId,
        commandId: CommandId.make(`swarm-post-${swarm.id}-${last.seq}`),
        threadId: swarm.parentThreadId,
        messageId: MessageId.make(`swarm-post-message-${swarm.id}-${last.seq}`),
        text: [
          `【Swarm 板面】${swarm.title}`,
          ...messages.map(
            (message) => `${message.sender} 发帖（seq ${message.seq}）：\n${message.body}`,
          ),
        ].join("\n"),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      });
      yield* store.updateSwarm({ swarmId: swarm.id, coordinatorCursorSeq: last.seq });
      return;
    }
    const roster = yield* store.listMembers(swarm.id);
    const target = roster.find((candidate) => candidate.name === input.memberName);
    if (!target) return;
    yield* withMemberTurnLock(
      target.id,
      Effect.gen(function* () {
        const member = (yield* store.listMembers(swarm.id)).find(
          (candidate) => candidate.id === target.id,
        );
        const targetSeq = yield* store.latestMessageSeq(swarm.id);
        if (member === undefined || member.childThreadId === null) return;
        if (member.status === "killed") return;
        const addressed = yield* collectAddressed(swarm.id, member, targetSeq);
        if (!addressed.messages.length) return;
        const current = yield* store.getSwarm(swarm.id);
        if (current === null || current.status !== "active") return;
        yield* sendAndMarkWorking({
          swarm: current,
          member,
          threadId: member.childThreadId,
          text: buildText(current, addressed),
          mode: "queue",
          seq: addressed.maxSeq,
          commitTurn: input.commitTurn,
        });
      }),
    );
  });

  const deliverWake: SwarmWakes["Service"]["deliverWake"] = (input) =>
    deliverWakeImpl(input).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Swarm wake delivery failed; the cursor stays put", { cause }),
      ),
    );

  return SwarmWakes.of({ wake, deliverWake, withMemberTurnLock });
});

export const layer = Layer.effect(SwarmWakes, make);
