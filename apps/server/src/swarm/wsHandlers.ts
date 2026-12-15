import {
  SwarmFailure,
  type SwarmGroup,
  SwarmId,
  type SwarmMention,
  type SwarmTimelineEntry,
  SWARM_WS_METHODS,
  SWARM_WS_RPCS,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import * as SwarmService from "./SwarmService.ts";

const SwarmRpcGroup = RpcGroup.make(...SWARM_WS_RPCS);

export const optionalLayer = Effect.serviceOption(SwarmService.SwarmService).pipe(
  Effect.map(
    Option.match({
      onNone: () => Layer.empty,
      onSome: (service) => Layer.succeed(SwarmService.SwarmService, service),
    }),
  ),
);

export const make = Effect.gen(function* () {
  const swarmOption = yield* Effect.serviceOption(SwarmService.SwarmService);
  const unavailable = () => new SwarmFailure({ code: "not_found", message: "Swarm 服务未启用。" });
  const requireSwarm = () => Effect.fromOption(swarmOption).pipe(Effect.mapError(unavailable));

  const create = Effect.fn("wsSwarm.create")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly title: string;
    readonly budget?:
      | {
          readonly maxTurns?: number | undefined;
          readonly pairPingPong?: number | undefined;
          readonly maxMembers?: number | undefined;
        }
      | undefined;
  }) {
    const swarm = yield* requireSwarm();
    const created = yield* swarm.init({
      caller: { kind: "thread", threadId: input.parentThreadId },
      title: input.title,
      ...(input.budget === undefined ? {} : { budget: input.budget }),
    });
    return yield* swarm.get(created.id);
  });

  const dispatch = Effect.fn("wsSwarm.dispatch")(function* (input: {
    readonly swarmId: string;
    readonly memberName: string;
    readonly text: string;
    readonly mode: "queue" | "steer";
  }) {
    const swarm = yield* requireSwarm();
    const swarmId = SwarmId.make(input.swarmId);
    const posted = yield* swarm.post({
      caller: { kind: "user" },
      swarmId,
      body: input.text,
      mentions: [input.memberName as SwarmMention],
      ...(input.mode === "steer" ? { steerMember: input.memberName } : {}),
    });
    return { message: posted.message, delivery: posted.wakes[0]?.delivery ?? "queued" };
  });

  const post = Effect.fn("wsSwarm.post")(function* (input: {
    readonly swarmId: string;
    readonly body: string;
    readonly mentions?: ReadonlyArray<string> | undefined;
  }) {
    const swarm = yield* requireSwarm();
    const result = yield* swarm.post({
      caller: { kind: "user" },
      swarmId: SwarmId.make(input.swarmId),
      body: input.body,
      mentions: (input.mentions ?? []) as ReadonlyArray<SwarmMention>,
    });
    return {
      message: result.message,
      wakes: result.wakes.map((wake) => ({
        memberName: wake.memberName,
        delivery: wake.delivery,
      })),
    };
  });

  const kill = Effect.fn("wsSwarm.kill")(function* (input: {
    readonly swarmId: string;
    readonly memberName?: string | undefined;
    readonly reason?: string | undefined;
  }) {
    const swarm = yield* requireSwarm();
    const swarmId = SwarmId.make(input.swarmId);
    if (input.memberName === undefined) {
      yield* swarm.emergencyStop(swarmId);
      const snapshot = yield* swarm.get(swarmId);
      return { swarm: snapshot.swarm, members: snapshot.members };
    }
    const members = yield* swarm.killMember({
      caller: { kind: "user" },
      swarmId,
      memberName: input.memberName,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
    const snapshot = yield* swarm.get(swarmId);
    return { swarm: snapshot.swarm, members };
  });

  return SwarmRpcGroup.of({
    [SWARM_WS_METHODS.list]: (input) =>
      requireSwarm().pipe(Effect.flatMap((swarm) => swarm.list(input))),
    [SWARM_WS_METHODS.get]: ({ swarmId }) =>
      requireSwarm().pipe(Effect.flatMap((swarm) => swarm.get(SwarmId.make(swarmId)))),
    [SWARM_WS_METHODS.create]: create,
    [SWARM_WS_METHODS.add]: ({ swarmId, members }) =>
      requireSwarm().pipe(
        Effect.flatMap((swarm) =>
          swarm
            .addMembers({ caller: { kind: "user" }, swarmId, members })
            .pipe(Effect.map((added) => ({ members: added }))),
        ),
      ),
    [SWARM_WS_METHODS.dispatch]: dispatch,
    [SWARM_WS_METHODS.post]: post,
    [SWARM_WS_METHODS.overview]: (input) =>
      requireSwarm().pipe(
        Effect.flatMap((swarm) =>
          swarm.updateOverview({
            caller: { kind: "user" },
            swarmId: SwarmId.make(input.swarmId),
            ...(input.goalMarkdown === undefined ? {} : { goalMarkdown: input.goalMarkdown }),
            ...(input.groups === undefined
              ? {}
              : { groups: input.groups as ReadonlyArray<SwarmGroup> }),
            ...(input.timeline === undefined
              ? {}
              : { timeline: input.timeline as ReadonlyArray<SwarmTimelineEntry> }),
          }),
        ),
      ),
    [SWARM_WS_METHODS.stop]: (input) =>
      requireSwarm().pipe(
        Effect.flatMap((swarm) =>
          input.action === "pause"
            ? swarm.pause({ swarmId: SwarmId.make(input.swarmId), reason: "user" })
            : swarm.resume(SwarmId.make(input.swarmId)),
        ),
      ),
    [SWARM_WS_METHODS.kill]: kill,
    [SWARM_WS_METHODS.model]: (input) =>
      requireSwarm().pipe(
        Effect.flatMap((swarm) =>
          swarm.switchModel({
            caller: { kind: "user" },
            swarmId: SwarmId.make(input.swarmId),
            memberName: input.memberName,
            target: input.target,
          }),
        ),
      ),
    [SWARM_WS_METHODS.merge]: (input) =>
      requireSwarm().pipe(
        Effect.flatMap((swarm) =>
          swarm
            .mergeControl({
              caller: { kind: "user" },
              swarmId: SwarmId.make(input.swarmId),
              memberName: input.memberName,
              action: input.action,
            })
            .pipe(Effect.map((members) => ({ members }))),
        ),
      ),
    [SWARM_WS_METHODS.subscribe]: ({ swarmId }) =>
      Stream.unwrap(
        requireSwarm().pipe(Effect.map((swarm) => swarm.subscribe(SwarmId.make(swarmId)))),
      ),
  });
});
