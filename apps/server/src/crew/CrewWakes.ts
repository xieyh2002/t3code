import {
  CommandId,
  MessageId,
  type Crew,
  CrewFailure,
  type CrewId,
  type CrewMember,
  type CrewMemberId,
  type CrewMessage,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as Layer from "effect/Layer";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewStore from "./CrewStore.ts";
import * as CrewWakePrompt from "./CrewWakePrompt.ts";

const WAKE_PAGE_SIZE = 200;

interface AddressedWake {
  readonly messages: ReadonlyArray<CrewMessage>;
  readonly afterSeq: number;
  readonly maxSeq: number;
}

export class CrewWakes extends Context.Service<
  CrewWakes,
  {
    readonly withMemberTurnLock: <A, E, R>(
      id: CrewMemberId,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    readonly wake: (input: {
      readonly crew: Crew;
      readonly member: CrewMember;
      readonly mode: "queue" | "steer";
      readonly commitTurn: () => void;
    }) => Effect.Effect<
      { readonly delivery: "started" | "queued" | "steered" | "restarted" },
      CrewFailure
    >;
    readonly deliverWake: (input: {
      readonly crewId: string;
      readonly memberName: string;
      readonly commitTurn: () => void;
    }) => Effect.Effect<void>;
  }
>()("t3/crew/CrewWakes") {}

const make = Effect.gen(function* () {
  const store = yield* CrewStore.CrewStore;
  const registry = yield* CrewRegistry.CrewRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* CrewEvents.CrewEvents;

  const locks = new Map<CrewMemberId, { semaphore: Semaphore.Semaphore; users: number }>();
  const withMemberTurnLock: CrewWakes["Service"]["withMemberTurnLock"] = (id, effect) =>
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

  const readThrough = Effect.fn("CrewWakes.readThrough")(function* (
    crewId: CrewId,
    afterSeq: number,
    targetSeq: number,
  ) {
    const collected: Array<CrewMessage> = [];
    let cursor = afterSeq;
    while (cursor < targetSeq) {
      const page = yield* store.readMessages({
        crewId,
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
    messages: ReadonlyArray<CrewMessage>,
    member: CrewMember,
  ): ReadonlyArray<CrewMessage> =>
    messages.filter(
      (message) =>
        !message.autoMirrored &&
        message.sender !== member.name &&
        (message.mentions.includes(member.name) || message.mentions.includes("all")),
    );

  const collectAddressed = Effect.fn("CrewWakes.collectAddressed")(function* (
    crewId: CrewId,
    member: CrewMember,
    targetSeq: number,
  ) {
    const readSeq = yield* store.memberBoardCursor(member.id);
    const deliveredSeq = yield* store.memberLastDelivered(member.id);
    const afterSeq = Math.max(readSeq, deliveredSeq);
    const messages = yield* readThrough(crewId, afterSeq, targetSeq);
    return { messages: addressedTo(messages, member), afterSeq, maxSeq: targetSeq };
  });

  const buildText = (crew: Crew, wake: AddressedWake): string =>
    CrewWakePrompt.wake({
      title: crew.title,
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
    readonly crew: Crew;
    readonly member: CrewMember;
    readonly threadId: ThreadId;
    readonly text: string;
    readonly mode: "queue" | "steer";
    readonly commitTurn: () => void;
    readonly seq: number;
  }) => {
    const current = registry.memberByThread(input.threadId);
    if (current !== undefined && current.member.status === "killed") {
      return Effect.fail(
        new CrewFailure({ code: "not_member", message: "成员已被结束，无法投递。" }),
      );
    }
    const messageId = MessageId.make(
      `crew-wake-message-${input.crew.id}-${input.member.id}-${input.seq}`,
    );
    const rollback = registry.markAwaiting(input.threadId, input.seq, messageId);
    return Effect.uninterruptibleMask((restore) =>
      threads
        .sendToThread({
          projectId: input.crew.projectId,
          commandId: CommandId.make(`crew-wake-${input.crew.id}-${input.member.id}-${input.seq}`),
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
              new CrewFailure({
                code: "member_busy",
                message: `无法向成员 ${input.member.name} 投递唤醒。`,
                cause,
              }),
          ),
          Effect.tap(() => markWorking(input.member, input.seq)),
        ),
    );
  };

  const markWorking = Effect.fn("CrewWakes.markWorking")(function* (
    member: CrewMember,
    deliveredSeq: number,
  ) {
    yield* store.updateMember({
      memberId: member.id,
      status: "working",
      lastDeliveredSeq: deliveredSeq,
      lastActiveAt: yield* DateTime.now,
    });
    const roster = yield* store.listMembers(member.crewId);
    const next = roster.find((candidate) => candidate.id === member.id);
    if (next !== undefined) {
      registry.updateMember(next);
      yield* events.publish({ type: "member.updated", member: next });
    }
  });

  const wake = Effect.fn("CrewWakes.wake")(function* (input: {
    readonly crew: Crew;
    readonly member: CrewMember;
    readonly mode: "queue" | "steer";
    readonly commitTurn: () => void;
  }) {
    return yield* withMemberTurnLock(
      input.member.id,
      Effect.gen(function* () {
        const crew = yield* store.getCrew(input.crew.id);
        const member = (yield* store.listMembers(input.crew.id)).find(
          (candidate) => candidate.id === input.member.id && candidate.status !== "killed",
        );
        if (!member)
          return yield* new CrewFailure({ code: "not_found", message: "成员已结束，无法唤醒。" });
        if (crew?.status !== "active") {
          return yield* new CrewFailure({
            code: "crew_halted",
            message: "Crew 已暂停或结束，无法唤醒成员。",
          });
        }
        if (member.childThreadId === null) {
          return yield* new CrewFailure({ code: "not_found", message: "成员线程尚未创建。" });
        }
        const targetSeq = yield* store.latestMessageSeq(crew.id);
        const addressed = yield* collectAddressed(crew.id, member, targetSeq);
        const result = yield* sendAndMarkWorking({
          crew,
          member,
          threadId: member.childThreadId,
          text: buildText(crew, addressed),
          mode: member.status === "working" ? "queue" : input.mode,
          seq: addressed.maxSeq,
          commitTurn: input.commitTurn,
        });
        return { delivery: result.delivery };
      }),
    );
  });

  const deliverWakeImpl = Effect.fn("CrewWakes.deliverWake")(function* (input: {
    readonly crewId: string;
    readonly memberName: string;
    readonly commitTurn: () => void;
  }) {
    const crew = yield* store.getCrew(input.crewId as CrewId);
    if (crew === null || crew.status !== "active") return;
    if (input.memberName === "coordinator") {
      const targetSeq = yield* store.latestMessageSeq(crew.id);

      const cursor = yield* store.coordinatorCursor(crew.id);
      const messages = (yield* readThrough(crew.id, cursor, targetSeq)).filter(
        (message) =>
          !message.autoMirrored &&
          message.sender !== "coordinator" &&
          (message.mentions.includes("coordinator") || message.mentions.includes("all")),
      );
      const last = messages.at(-1);
      if (!last || (yield* store.getCrew(crew.id))?.status !== "active") return;
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`crew-post-${crew.id}-${last.seq}`),
        threadId: crew.parentThreadId,
        messageId: MessageId.make(`crew-post-message-${crew.id}-${last.seq}`),
        text: [
          `【Crew 板面】${crew.title}`,
          ...messages.map(
            (message) => `${message.sender} 发帖（seq ${message.seq}）：\n${message.body}`,
          ),
        ].join("\n"),
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        notification: {
          source: { kind: "system", crewBoard: true },
          outcome: "updated",
          summary: "Crew 板面更新",
        },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* store.updateCrew({ crewId: crew.id, coordinatorCursorSeq: last.seq });
      return;
    }
    const roster = yield* store.listMembers(crew.id);
    const target = roster.find((candidate) => candidate.name === input.memberName);
    if (!target) return;
    yield* withMemberTurnLock(
      target.id,
      Effect.gen(function* () {
        const member = (yield* store.listMembers(crew.id)).find(
          (candidate) => candidate.id === target.id,
        );
        const targetSeq = yield* store.latestMessageSeq(crew.id);
        if (member === undefined || member.childThreadId === null) return;
        if (member.status === "killed") return;
        const addressed = yield* collectAddressed(crew.id, member, targetSeq);
        if (!addressed.messages.length) return;
        const current = yield* store.getCrew(crew.id);
        if (current === null || current.status !== "active") return;
        yield* sendAndMarkWorking({
          crew: current,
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

  const deliverWake: CrewWakes["Service"]["deliverWake"] = (input) =>
    deliverWakeImpl(input).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Crew wake delivery failed; the cursor stays put", { cause }),
      ),
    );

  return CrewWakes.of({ wake, deliverWake, withMemberTurnLock });
});

export const layer = Layer.effect(CrewWakes, make);
