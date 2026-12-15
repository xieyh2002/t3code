import {
  CrewFailure,
  type CrewGroup,
  CrewId,
  type CrewMention,
  type CrewTimelineEntry,
  CREW_WS_METHODS,
  CREW_WS_RPCS,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import * as CrewService from "./CrewService.ts";

const CrewRpcGroup = RpcGroup.make(...CREW_WS_RPCS);

export const optionalLayer = Effect.serviceOption(CrewService.CrewService).pipe(
  Effect.map(
    Option.match({
      onNone: () => Layer.empty,
      onSome: (service) => Layer.succeed(CrewService.CrewService, service),
    }),
  ),
);

export const make = Effect.gen(function* () {
  const crewOption = yield* Effect.serviceOption(CrewService.CrewService);
  const unavailable = () => new CrewFailure({ code: "not_found", message: "Crew 服务未启用。" });
  const requireCrew = () => Effect.fromOption(crewOption).pipe(Effect.mapError(unavailable));

  const create = Effect.fn("wsCrew.create")(function* (input: {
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
    const crew = yield* requireCrew();
    const created = yield* crew.init({
      caller: { kind: "thread", threadId: input.parentThreadId },
      title: input.title,
      ...(input.budget === undefined ? {} : { budget: input.budget }),
    });
    return yield* crew.get(created.id);
  });

  const dispatch = Effect.fn("wsCrew.dispatch")(function* (input: {
    readonly crewId: string;
    readonly memberName: string;
    readonly text: string;
    readonly mode: "queue" | "steer";
  }) {
    const crew = yield* requireCrew();
    const crewId = CrewId.make(input.crewId);
    const posted = yield* crew.post({
      caller: { kind: "user" },
      crewId,
      body: input.text,
      mentions: [input.memberName as CrewMention],
      ...(input.mode === "steer" ? { steerMember: input.memberName } : {}),
    });
    return { message: posted.message, delivery: posted.wakes[0]?.delivery ?? "queued" };
  });

  const post = Effect.fn("wsCrew.post")(function* (input: {
    readonly crewId: string;
    readonly body: string;
    readonly mentions?: ReadonlyArray<string> | undefined;
  }) {
    const crew = yield* requireCrew();
    const result = yield* crew.post({
      caller: { kind: "user" },
      crewId: CrewId.make(input.crewId),
      body: input.body,
      mentions: (input.mentions ?? []) as ReadonlyArray<CrewMention>,
    });
    return {
      message: result.message,
      wakes: result.wakes.map((wake) => ({
        memberName: wake.memberName,
        delivery: wake.delivery,
      })),
    };
  });

  const kill = Effect.fn("wsCrew.kill")(function* (input: {
    readonly crewId: string;
    readonly memberName?: string | undefined;
    readonly reason?: string | undefined;
  }) {
    const crew = yield* requireCrew();
    const crewId = CrewId.make(input.crewId);
    if (input.memberName === undefined) {
      yield* crew.emergencyStop(crewId);
      const snapshot = yield* crew.get(crewId);
      return { crew: snapshot.crew, members: snapshot.members };
    }
    const members = yield* crew.killMember({
      caller: { kind: "user" },
      crewId,
      memberName: input.memberName,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
    const snapshot = yield* crew.get(crewId);
    return { crew: snapshot.crew, members };
  });

  return CrewRpcGroup.of({
    [CREW_WS_METHODS.list]: (input) =>
      requireCrew().pipe(Effect.flatMap((crew) => crew.list(input))),
    [CREW_WS_METHODS.get]: ({ crewId }) =>
      requireCrew().pipe(Effect.flatMap((crew) => crew.get(CrewId.make(crewId)))),
    [CREW_WS_METHODS.create]: create,
    [CREW_WS_METHODS.add]: ({ crewId, members }) =>
      requireCrew().pipe(
        Effect.flatMap((crew) =>
          crew
            .addMembers({ caller: { kind: "user" }, crewId, members })
            .pipe(Effect.map((added) => ({ members: added }))),
        ),
      ),
    [CREW_WS_METHODS.dispatch]: dispatch,
    [CREW_WS_METHODS.post]: post,
    [CREW_WS_METHODS.overview]: (input) =>
      requireCrew().pipe(
        Effect.flatMap((crew) =>
          crew.updateOverview({
            caller: { kind: "user" },
            crewId: CrewId.make(input.crewId),
            ...(input.goalMarkdown === undefined ? {} : { goalMarkdown: input.goalMarkdown }),
            ...(input.groups === undefined
              ? {}
              : { groups: input.groups as ReadonlyArray<CrewGroup> }),
            ...(input.timeline === undefined
              ? {}
              : { timeline: input.timeline as ReadonlyArray<CrewTimelineEntry> }),
          }),
        ),
      ),
    [CREW_WS_METHODS.stop]: (input) =>
      requireCrew().pipe(
        Effect.flatMap((crew) =>
          input.action === "pause"
            ? crew.pause({ crewId: CrewId.make(input.crewId), reason: "user" })
            : crew.resume(CrewId.make(input.crewId)),
        ),
      ),
    [CREW_WS_METHODS.kill]: kill,
    [CREW_WS_METHODS.model]: (input) =>
      requireCrew().pipe(
        Effect.flatMap((crew) =>
          crew.switchModel({
            caller: { kind: "user" },
            crewId: CrewId.make(input.crewId),
            memberName: input.memberName,
            target: input.target,
          }),
        ),
      ),
    [CREW_WS_METHODS.merge]: (input) =>
      requireCrew().pipe(
        Effect.flatMap((crew) =>
          crew
            .mergeControl({
              caller: { kind: "user" },
              crewId: CrewId.make(input.crewId),
              memberName: input.memberName,
              action: input.action,
            })
            .pipe(Effect.map((members) => ({ members }))),
        ),
      ),
    [CREW_WS_METHODS.subscribe]: ({ crewId }) =>
      Stream.unwrap(requireCrew().pipe(Effect.map((crew) => crew.subscribe(CrewId.make(crewId))))),
  });
});
