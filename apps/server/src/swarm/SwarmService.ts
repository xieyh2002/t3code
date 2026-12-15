import {
  CommandId,
  type ModelSelection,
  type ProjectId,
  type Swarm,
  SwarmFailure,
  type SwarmGroup,
  type SwarmHaltReason,
  SwarmId,
  type SwarmMcpMemberSpec,
  type SwarmMcpTarget,
  type SwarmMember,
  type SwarmMemberDiff,
  SwarmMemberId,
  SwarmMemberName,
  SwarmMention,
  type SwarmMessage,
  type SwarmMessageKind,
  type SwarmOverview,
  type SwarmRolePreset,
  type SwarmSnapshot,
  type SwarmStreamEvent,
  type SwarmTimelineEntry,
  type SwarmWorkspaceMode,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { modelSelectionCommandType, modelSelectionsEqual } from "@t3tools/shared/model";
import * as ReviewService from "../review/ReviewService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SwarmCircuitBreaker from "./SwarmCircuitBreaker.ts";
import * as SwarmEvents from "./SwarmEvents.ts";
import * as SwarmFork from "./SwarmFork.ts";
import * as SwarmReactor from "./SwarmReactor.ts";
import * as SwarmRegistry from "./SwarmRegistry.ts";
import * as SwarmRouterGuard from "./SwarmRouterGuard.ts";
import * as SwarmStore from "./SwarmStore.ts";
import * as SwarmTimeline from "./SwarmTimeline.ts";
import * as SwarmWakes from "./SwarmWakes.ts";
import * as SwarmWakePrompt from "./SwarmWakePrompt.ts";

export type SwarmCaller =
  | { readonly kind: "coordinator"; readonly swarmId: SwarmId }
  | { readonly kind: "member"; readonly swarmId: SwarmId; readonly member: SwarmMember }
  | { readonly kind: "user" }
  | { readonly kind: "thread"; readonly threadId: ThreadId };

const SNAPSHOT_MESSAGE_LIMIT = 50;

const isSwarmMention = Schema.is(SwarmMention);
const isSwarmMemberName = Schema.is(SwarmMemberName);

type SwarmBudgetPatch = {
  readonly maxTurns?: number | undefined;
  readonly pairPingPong?: number | undefined;
  readonly maxMembers?: number | undefined;
};

const defaultBudget = Effect.fn("SwarmService.defaultBudget")(function* (patch: SwarmBudgetPatch) {
  const merged = {
    maxTurns: patch.maxTurns ?? SwarmRouterGuard.DEFAULT_BUDGET.maxTurns,
    pairPingPong: patch.pairPingPong ?? SwarmRouterGuard.DEFAULT_BUDGET.pairPingPong,
    maxMembers: patch.maxMembers ?? SwarmRouterGuard.DEFAULT_BUDGET.maxMembers,
  };
  const valid =
    Number.isInteger(merged.maxTurns) &&
    merged.maxTurns >= 1 &&
    merged.maxTurns <= 500 &&
    Number.isInteger(merged.pairPingPong) &&
    merged.pairPingPong >= 1 &&
    merged.pairPingPong <= 50 &&
    Number.isInteger(merged.maxMembers) &&
    merged.maxMembers >= 1 &&
    merged.maxMembers <= 24;
  if (!valid) {
    return yield* new SwarmFailure({
      code: "invalid_request",
      message: "预算需为整数：maxTurns 1..500、pairPingPong 1..50、maxMembers 1..24。",
    });
  }
  return merged;
});

export class SwarmService extends Context.Service<
  SwarmService,
  {
    readonly resolveCaller: (threadId: ThreadId) => SwarmCaller;
    readonly init: (input: {
      readonly caller: SwarmCaller;
      readonly title: string;
      readonly budget?: SwarmBudgetPatch;
      readonly goal?: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
    readonly rename: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly title: string;
    }) => Effect.Effect<Swarm, SwarmFailure>;
    readonly get: (swarmId: SwarmId) => Effect.Effect<SwarmSnapshot, SwarmFailure>;
    readonly list: (input: {
      readonly projectId?: ProjectId | undefined;
      readonly parentThreadId?: ThreadId | undefined;
    }) => Effect.Effect<ReadonlyArray<Swarm>, SwarmFailure>;
    readonly addMembers: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly members: ReadonlyArray<SwarmMcpMemberSpec>;
    }) => Effect.Effect<ReadonlyArray<SwarmMember>, SwarmFailure>;
    readonly post: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly body: string;
      readonly mentions: ReadonlyArray<SwarmMention>;
      readonly kind?: SwarmMessageKind;
      readonly steerMember?: string;
    }) => Effect.Effect<
      {
        readonly message: SwarmMessage;
        readonly wakes: ReadonlyArray<{
          readonly memberName: string;
          readonly delivery: "started" | "queued" | "steered" | "restarted";
        }>;
      },
      SwarmFailure
    >;
    readonly readBoard: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly afterSeq?: number;
      readonly limit?: number;
    }) => Effect.Effect<
      { readonly messages: ReadonlyArray<SwarmMessage>; readonly nextSeq: number },
      SwarmFailure
    >;
    readonly updateOverview: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly goalMarkdown?: string;
      readonly groups?: ReadonlyArray<SwarmGroup>;
      readonly timeline?: ReadonlyArray<SwarmTimelineEntry>;
    }) => Effect.Effect<SwarmOverview, SwarmFailure>;
    readonly pause: (input: {
      readonly swarmId: SwarmId;
      readonly reason: SwarmHaltReason;
    }) => Effect.Effect<Swarm, SwarmFailure>;
    readonly resume: (swarmId: SwarmId) => Effect.Effect<Swarm, SwarmFailure>;
    readonly emergencyStop: (swarmId: SwarmId) => Effect.Effect<Swarm, SwarmFailure>;
    readonly wake: (input: {
      readonly swarmId: SwarmId;
      readonly memberName: string;
      readonly mode: "queue" | "steer";
    }) => Effect.Effect<
      { readonly delivery: "started" | "queued" | "steered" | "restarted" },
      SwarmFailure
    >;
    readonly killMember: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly memberName: string;
      readonly reason?: string;
    }) => Effect.Effect<ReadonlyArray<SwarmMember>, SwarmFailure>;
    readonly switchModel: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly memberName: string;
      readonly target: SwarmMcpTarget;
    }) => Effect.Effect<SwarmMember, SwarmFailure>;
    readonly memberDiff: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly memberName: string;
    }) => Effect.Effect<SwarmMemberDiff, SwarmFailure>;
    readonly mergeControl: (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly memberName: string;
      readonly action: "begin" | "done" | "abort";
    }) => Effect.Effect<ReadonlyArray<SwarmMember>, SwarmFailure>;
    readonly subscribe: (swarmId: SwarmId) => Stream.Stream<SwarmStreamEvent, SwarmFailure>;
  }
>()("t3/swarm/SwarmService") {}

const make = Effect.gen(function* () {
  const store = yield* SwarmStore.SwarmStore;
  const registry = yield* SwarmRegistry.SwarmRegistry;
  const breaker = yield* SwarmCircuitBreaker.SwarmCircuitBreaker;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const review = yield* ReviewService.ReviewService;
  const events = yield* SwarmEvents.SwarmEvents;
  const reactor = yield* SwarmReactor.SwarmReactor;
  const wakes = yield* SwarmWakes.SwarmWakes;

  const publish = (event: SwarmStreamEvent) => events.publish(event).pipe(Effect.ignore);

  const logUnavailable = (message: string) => Effect.logWarning(`swarm: ${message}`);

  const resolveCaller = (threadId: ThreadId): SwarmCaller => {
    const participant = registry.resolve(threadId);
    if (participant === null) return { kind: "thread", threadId };
    if (participant.kind === "coordinator") {
      return { kind: "coordinator", swarmId: participant.swarm.id };
    }
    return { kind: "member", swarmId: participant.swarm.id, member: participant.member };
  };

  const callerSwarmId = (caller: SwarmCaller): SwarmId | null => {
    if (caller.kind === "coordinator" || caller.kind === "member") return caller.swarmId;
    return null;
  };

  const requireSwarm = Effect.fn("SwarmService.requireSwarm")(function* (swarmId: SwarmId) {
    const swarm = yield* store.getSwarm(swarmId);
    if (swarm === null) {
      return yield* new SwarmFailure({ code: "not_found", message: "Swarm 不存在。" });
    }
    return swarm;
  });

  const requireMutableSwarm = Effect.fn("SwarmService.requireMutableSwarm")(function* (
    swarmId: SwarmId,
  ) {
    const swarm = yield* requireSwarm(swarmId);
    if (swarm.status === "stopped" || swarm.status === "completed") {
      return yield* new SwarmFailure({ code: "swarm_halted", message: "Swarm 已结束。" });
    }
    return swarm;
  });

  const requireSameSwarm = Effect.fn("SwarmService.requireSameSwarm")(function* (
    caller: SwarmCaller,
    swarmId: SwarmId,
  ) {
    if (caller.kind === "user") return;
    const own = callerSwarmId(caller);
    if (own === null) {
      return yield* new SwarmFailure({
        code: "not_member",
        message: "你尚未加入任何 Swarm。",
      });
    }
    if (own !== swarmId) {
      return yield* new SwarmFailure({ code: "not_member", message: "该 Swarm 不属于你。" });
    }
  });

  const requireCoordinator = Effect.fn("SwarmService.requireCoordinator")(function* (
    caller: SwarmCaller,
    swarmId: SwarmId,
  ) {
    if (caller.kind === "coordinator" && caller.swarmId === swarmId) return;
    if (caller.kind === "user") return;
    return yield* new SwarmFailure({
      code: "not_coordinator",
      message: "该操作仅 Coordinator 可执行。",
    });
  });

  const loadProjection = Effect.fn("SwarmService.loadProjection")(function* (threadId: ThreadId) {
    return yield* threads.getThreadProjection(threadId).pipe(
      Effect.mapError(
        (cause) =>
          new SwarmFailure({
            code: "invalid_request",
            message: "父线程不存在或不可读。",
            cause,
          }),
      ),
    );
  });

  const snapshotOf = Effect.fn("SwarmService.snapshotOf")(function* (swarm: Swarm) {
    const overview = (yield* store.getOverview(swarm.id)) ?? {
      revision: 1,
      goalMarkdown: "",
      groups: [],
      timeline: [],
      updatedAt: swarm.createdAt,
    };
    const members = yield* store.listMembers(swarm.id);
    const latest = yield* store.latestMessageSeq(swarm.id);
    const messages = yield* store.readMessages({
      swarmId: swarm.id,
      afterSeq: Math.max(0, latest - SNAPSHOT_MESSAGE_LIMIT),
      limit: SNAPSHOT_MESSAGE_LIMIT,
    });
    return { swarm, overview, members, messages, nextSeq: latest + 1 };
  });

  const appendMessage = Effect.fn("SwarmService.appendMessage")(function* (input: {
    readonly swarm: Swarm;
    readonly sender: string;
    readonly memberId: SwarmMemberId | null;
    readonly mentions: ReadonlyArray<SwarmMention>;
    readonly body: string;
    readonly kind: SwarmMessageKind;
    readonly autoMirrored: boolean;
  }) {
    const message = yield* store.appendMessage({
      swarmId: input.swarm.id,
      sender: input.sender,
      memberId: input.memberId,
      mentions: input.mentions,
      body: input.body,
      kind: input.kind,
      autoMirrored: input.autoMirrored,
    });
    yield* publish({ type: "message.appended", message });
    return message;
  });

  const updateSwarmRecord = Effect.fn("SwarmService.updateSwarmRecord")(function* (swarm: Swarm) {
    const next = yield* requireSwarm(swarm.id);
    registry.updateSwarm(next);
    yield* publish({ type: "swarm.updated", swarm: next });
    return next;
  });

  const init = Effect.fn("SwarmService.init")(function* (input: {
    readonly caller: SwarmCaller;
    readonly title: string;
    readonly budget?: SwarmBudgetPatch;
    readonly goal?: string;
  }) {
    if (input.caller.kind !== "thread" || registry.isParticipant(input.caller.threadId)) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: "该线程已在 Swarm 中，不能再次初始化。",
      });
    }
    if (input.title.trim().length === 0) {
      return yield* new SwarmFailure({ code: "invalid_request", message: "缺少 title。" });
    }
    const projection = yield* loadProjection(input.caller.threadId);
    const budget = yield* defaultBudget(input.budget ?? {});
    const now = yield* DateTime.now;
    const swarm: Swarm = {
      id: SwarmId.make(yield* randomUuidV4),
      parentThreadId: input.caller.threadId,
      projectId: projection.thread.projectId,
      title: input.title,
      status: "active",
      budget,
      totalTurnsUsed: 0,
      haltedReason: null,
      createdAt: now,
      updatedAt: now,
    };
    yield* store.insertSwarm(swarm, 0);
    yield* store.upsertOverview({
      swarmId: swarm.id,
      goalMarkdown: input.goal ?? "",
    });
    registry.trackSwarm(swarm);
    yield* publish({ type: "snapshot", snapshot: yield* snapshotOf(swarm) });
    return swarm;
  });

  const rename = Effect.fn("SwarmService.rename")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly title: string;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    yield* requireCoordinator(input.caller, input.swarmId);
    if (input.title.trim().length === 0) {
      return yield* new SwarmFailure({ code: "invalid_request", message: "缺少 title。" });
    }
    yield* store.updateSwarm({ swarmId: input.swarmId, title: input.title });
    return yield* updateSwarmRecord(yield* requireSwarm(input.swarmId));
  });

  const get = Effect.fn("SwarmService.get")(function* (swarmId: SwarmId) {
    return yield* snapshotOf(yield* requireSwarm(swarmId));
  });

  const list = Effect.fn("SwarmService.list")(function* (input: {
    readonly projectId?: ProjectId | undefined;
    readonly parentThreadId?: ThreadId | undefined;
  }) {
    return yield* store.listSwarms(input);
  });

  const creationLocks = new Map<SwarmId, Semaphore.Semaphore>();

  const assistantTexts = (
    messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
  ): ReadonlyArray<string> =>
    messages
      .filter((message) => message.role === "assistant")
      .map((message) => message.text.trim())
      .filter((text) => text.length > 0);

  const memberStatusLine = (member: SwarmMember): string =>
    `状态：${member.status}；已用轮次：${member.turnsUsed}；工作区：${
      member.workspace === "worktree" ? "独立 worktree" : "共享工作区"
    }`;

  const forkSummaryFor = Effect.fn("SwarmService.forkSummaryFor")(function* (input: {
    readonly swarm: Swarm;
    readonly spec: SwarmMcpMemberSpec;
    readonly roster: ReadonlyArray<SwarmMember>;
    readonly forkFrom: string;
  }) {
    const { swarm, spec, roster, forkFrom } = input;
    if (forkFrom === spec.name) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: "forkFrom 不能是成员自己。",
      });
    }
    const overview = yield* store.getOverview(swarm.id);
    if (forkFrom === "coordinator") {
      const snapshot = yield* threads.getThreadSnapshot(swarm.parentThreadId).pipe(
        Effect.mapError(
          (cause) =>
            new SwarmFailure({
              code: "invalid_request",
              message: "Coordinator 线程快照不可读，无法继承上下文。",
              cause,
            }),
        ),
      );

      return {
        forkFrom,
        summary: SwarmFork.buildForkSummary({
          sourceName: "coordinator",
          task: overview?.goalMarkdown,
          updates: yield* store.recentPosts(
            swarm.id,
            "coordinator",
            SwarmFork.FORK_BOARD_POST_LIMIT,
          ),
          outputs: assistantTexts(snapshot.projection.messages),
          status: `Coordinator 线程：${swarm.parentThreadId}`,
        }),
      };
    }
    const source = roster.find((member) => member.name === forkFrom && member.status !== "killed");
    if (source === undefined) {
      return yield* new SwarmFailure({
        code: "not_found",
        message: `forkFrom 指向的成员 ${forkFrom} 不存在或已结束。`,
      });
    }
    if (source.childThreadId === null) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: `成员 ${source.name} 还没有分配线程，无法继承上下文。`,
      });
    }
    const snapshot = yield* threads.getThreadSnapshot(source.childThreadId).pipe(
      Effect.mapError(
        (cause) =>
          new SwarmFailure({
            code: "invalid_request",
            message: `成员 ${source.name} 的线程快照不可读，无法继承上下文。`,
            cause,
          }),
      ),
    );
    return {
      forkFrom,
      summary: SwarmFork.buildForkSummary({
        sourceName: source.name,
        task: yield* store.firstBrief(source.id),
        updates: yield* store.recentPosts(swarm.id, source.name, SwarmFork.FORK_BOARD_POST_LIMIT),
        outputs: assistantTexts(snapshot.projection.messages),
        status: memberStatusLine(source),
      }),
    };
  });

  const addMembers = Effect.fn("SwarmService.addMembers")(
    function* (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly members: ReadonlyArray<SwarmMcpMemberSpec>;
    }) {
      yield* requireSameSwarm(input.caller, input.swarmId);
      yield* requireCoordinator(input.caller, input.swarmId);
      const swarm = yield* requireMutableSwarm(input.swarmId);
      if (swarm.status !== "active") {
        return yield* new SwarmFailure({ code: "swarm_halted", message: "Swarm 已暂停或结束。" });
      }
      const parent = yield* loadProjection(swarm.parentThreadId);
      const roster = yield* store.listMembers(swarm.id);
      const live = roster.filter((member) => member.status !== "killed");
      if (live.length + input.members.length > swarm.budget.maxMembers) {
        return yield* new SwarmFailure({
          code: "invalid_request",
          message: `成员数超过上限 ${swarm.budget.maxMembers}。`,
        });
      }
      const coordinatorRoute = {
        providerInstanceId: parent.thread.modelSelection.instanceId,
        model: parent.thread.modelSelection.model,
      };
      const seenNames = new Set(roster.map((member) => member.name));
      const baseRefName = parent.thread.branch ?? "HEAD";
      const validated: Array<{
        readonly spec: SwarmMcpMemberSpec;
        readonly route: SwarmRouterGuard.SwarmRoute;
        readonly workspace: SwarmWorkspaceMode;
        readonly forkFrom?: string;
        readonly forkSummary?: string;
      }> = [];
      for (const spec of input.members) {
        if (!isSwarmMemberName(spec.name)) {
          return yield* new SwarmFailure({
            code: "invalid_request",
            message: `花名 ${spec.name} 不合法。`,
          });
        }
        if (seenNames.has(spec.name)) {
          return yield* new SwarmFailure({
            code: "name_taken",
            message: `花名 ${spec.name} 已被占用。`,
          });
        }
        seenNames.add(spec.name);
        const route = yield* SwarmRouterGuard.resolveRoute({ spec, coordinator: coordinatorRoute });
        const workspace =
          spec.workspace ??
          (spec.preset === undefined ? "worktree" : SwarmRouterGuard.defaultWorkspace[spec.preset]);
        const inherited =
          spec.forkFrom === undefined
            ? undefined
            : yield* forkSummaryFor({
                swarm,
                spec,
                roster,
                forkFrom: spec.forkFrom,
              });
        validated.push({
          spec,
          route,
          workspace,
          ...(inherited === undefined
            ? {}
            : { forkFrom: inherited.forkFrom, forkSummary: inherited.summary }),
        });
      }

      const created: Array<SwarmMember> = [];
      for (const entry of validated) {
        const label =
          entry.spec.preset === undefined
            ? "自定义"
            : SwarmWakePrompt.PRESET_LABELS[entry.spec.preset as SwarmRolePreset];
        let workspace = entry.workspace;
        let workspaceStrategy: ThreadLaunch.ThreadLaunchWorkspaceStrategy =
          workspace === "worktree"
            ? { type: "worktree", baseRef: baseRefName, startFromOrigin: false }
            : { type: "root" };
        let downgraded = false;
        if (workspaceStrategy.type === "worktree") {
          const check = yield* launches
            .checkWorktreeBase({ projectId: swarm.projectId, workspaceStrategy })
            .pipe(
              Effect.matchEffect({
                onSuccess: () => Effect.succeed(null),
                onFailure: (error) =>
                  error._tag === "ThreadLaunchNotRepositoryError"
                    ? Effect.succeed(error)
                    : Effect.fail(
                        new SwarmFailure({
                          code: "invalid_request",
                          message: `worktree 基线不可用：${error.message}`,
                          cause: error,
                        }),
                      ),
              }),
            );
          if (check !== null) {
            downgraded = true;
            yield* logUnavailable(`worktree 不可用，降级为共享工作区：${check.message}`);
            workspace = "inherit";
            workspaceStrategy = { type: "root" };
          }
        }
        const initialText = SwarmWakePrompt.brief({
          title: swarm.title,
          name: entry.spec.name,
          presetLabel: label,
          task: entry.spec.task,
          workspaceLabel: workspace === "worktree" ? "独立 worktree" : "共享工作区",
          ...(entry.forkSummary === undefined ? {} : { forkSummary: entry.forkSummary }),
        });
        const launch = yield* launches
          .launch({
            commandId: CommandId.make(yield* randomUuidV4),
            projectId: swarm.projectId,
            title: `[${label}] ${entry.spec.task.split("\n")[0]?.slice(0, 80) ?? entry.spec.name}`,
            generateTitle: false,
            titleRenamed: true,
            modelSelection: {
              instanceId: entry.route.providerInstanceId,
              model: entry.route.model,
              options: entry.route.options,
            } satisfies ModelSelection,
            runtimeMode: parent.thread.runtimeMode,
            interactionMode: parent.thread.interactionMode,
            workspaceStrategy,
            initialMessage: { text: initialText, attachments: [] },
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new SwarmFailure({
                  code: "invalid_request",
                  message: `启动成员 ${entry.spec.name} 失败。`,
                  cause,
                }),
            ),
          );
        const member: SwarmMember = {
          id: SwarmMemberId.make(yield* randomUuidV4),
          swarmId: swarm.id,
          name: entry.spec.name,
          preset: entry.spec.preset ?? null,
          role: entry.route.role,
          providerInstanceId: entry.route.providerInstanceId,
          model: entry.route.model,
          options: [...entry.route.options],
          workspace,
          worktreePath: launch.projection.thread.worktreePath,
          childThreadId: launch.threadId,
          status: "pending",
          createdBy: "coordinator",
          turnsUsed: 0,
          lastActiveAt: null,
          baseRef: workspace === "worktree" ? baseRefName : null,
          forkedFrom: entry.forkFrom ?? null,
          mergeStartedAt: null,
          mergedAt: null,
        };
        yield* store.insertMembers([member], 0);
        registry.trackMember(member);
        yield* publish({ type: "member.updated", member });
        const brief = yield* appendMessage({
          swarm,
          sender: "coordinator",
          memberId: member.id,
          mentions: [member.name],
          body: entry.spec.task,
          kind: "brief",
          autoMirrored: false,
        });
        yield* store.updateMember({ memberId: member.id, boardCursorSeq: brief.seq });
        if (entry.forkFrom !== undefined) {
          yield* appendMessage({
            swarm,
            sender: "system",
            memberId: member.id,
            mentions: [],
            body: `成员 ${member.name} 继承了${
              entry.forkFrom === "coordinator" ? " Coordinator " : `成员 ${entry.forkFrom} `
            }的上下文摘要。`,
            kind: "system",
            autoMirrored: false,
          });
        }
        if (downgraded) {
          yield* appendMessage({
            swarm,
            sender: "system",
            memberId: member.id,
            mentions: [],
            body: `成员 ${member.name} 的工作区已降级为共享工作区：父目录不是 Git 仓库。`,
            kind: "system",
            autoMirrored: false,
          });
        }
        yield* reactor.compensateStart({ swarm, member, wakeSeq: brief.seq });
        created.push({ ...member });
      }
      return created;
    },
    (effect, input) =>
      Effect.suspend(() => {
        let lock = creationLocks.get(input.swarmId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          creationLocks.set(input.swarmId, lock);
        }
        return lock.withPermits(1)(effect);
      }),
  );

  const post = Effect.fn("SwarmService.post")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly body: string;
    readonly mentions: ReadonlyArray<SwarmMention>;
    readonly kind?: SwarmMessageKind;
    readonly steerMember?: string;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    if (input.body.trim().length === 0) {
      return yield* new SwarmFailure({ code: "invalid_request", message: "缺少 body。" });
    }
    const swarm = yield* requireSwarm(input.swarmId);
    if (swarm.status !== "active") {
      return yield* new SwarmFailure({ code: "swarm_halted", message: "Swarm 已暂停或结束。" });
    }
    const roster = yield* store.listMembers(swarm.id);
    const live = roster.filter((member) => member.status !== "killed");
    const memberSender = input.caller.kind === "member" ? input.caller.member : undefined;
    const sender =
      memberSender === undefined
        ? input.caller.kind === "coordinator"
          ? "coordinator"
          : "user"
        : memberSender.name;
    for (const mention of input.mentions) {
      if (!isSwarmMention(mention)) {
        return yield* new SwarmFailure({
          code: "invalid_request",
          message: `非法 mention：${mention}`,
        });
      }
      if (
        mention !== "all" &&
        mention !== "coordinator" &&
        !live.some((member) => member.name === mention)
      ) {
        return yield* new SwarmFailure({
          code: "not_found",
          message: `成员 ${mention} 不存在。`,
        });
      }
    }
    const message = yield* appendMessage({
      swarm,
      sender,
      memberId: memberSender?.id ?? null,
      mentions: input.mentions,
      body: input.body,
      kind: input.kind ?? "chat",
      autoMirrored: false,
    });
    const targetMap = new Map<string, SwarmMember>();
    for (const mention of input.mentions) {
      if (mention === "all") {
        for (const member of live) {
          if (member.id !== memberSender?.id) targetMap.set(member.id, member);
        }
      } else if (mention !== "coordinator") {
        const member = live.find((candidate) => candidate.name === mention);
        if (member !== undefined && member.id !== memberSender?.id)
          targetMap.set(member.id, member);
      }
    }
    const targets = [...targetMap.values()];
    if (memberSender !== undefined) {
      yield* breaker.resetPairs({
        swarmId: swarm.id,
        sender,
        keep: targets.map((target) => target.name),
      });
    }
    const wakes: Array<{
      memberName: string;
      delivery: "started" | "queued" | "steered" | "restarted";
    }> = [];
    for (const target of targets) {
      if (memberSender !== undefined)
        yield* breaker.checkPair({ swarm, from: sender, to: target.name });
      if (input.steerMember === target.name) {
        const result = yield* wake({ swarmId: swarm.id, memberName: target.name, mode: "steer" });
        wakes.push({ memberName: target.name, delivery: result.delivery });
        continue;
      }
      yield* breaker.scheduleWake({
        swarmId: swarm.id,
        memberName: target.name,
      });
      wakes.push({ memberName: target.name, delivery: "queued" });
    }
    if (input.mentions.includes("coordinator") || input.mentions.includes("all")) {
      if (sender !== "coordinator") {
        yield* breaker.scheduleWake({ swarmId: swarm.id, memberName: "coordinator" });
        wakes.push({ memberName: "coordinator", delivery: "queued" });
      }
    }
    return { message, wakes };
  });

  const readBoard = Effect.fn("SwarmService.readBoard")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly afterSeq?: number;
    readonly limit?: number;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    const swarm = yield* requireSwarm(input.swarmId);
    const cursor =
      input.caller.kind === "member"
        ? yield* store.memberBoardCursor(input.caller.member.id)
        : yield* store.coordinatorCursor(swarm.id);
    const messages = yield* store.readMessages({
      swarmId: swarm.id,
      afterSeq: input.afterSeq ?? cursor,
      limit: input.limit ?? SNAPSHOT_MESSAGE_LIMIT,
    });
    const last = messages.at(-1);
    if (last !== undefined) {
      if (input.caller.kind === "member") {
        yield* store.updateMember({ memberId: input.caller.member.id, boardCursorSeq: last.seq });
      } else {
        yield* store.updateSwarm({ swarmId: swarm.id, coordinatorCursorSeq: last.seq });
      }
    }
    return { messages, nextSeq: (last?.seq ?? cursor) + 1 };
  });

  const updateOverview = Effect.fn("SwarmService.updateOverview")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly goalMarkdown?: string;
    readonly groups?: ReadonlyArray<SwarmGroup>;
    readonly timeline?: ReadonlyArray<SwarmTimelineEntry>;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    yield* requireCoordinator(input.caller, input.swarmId);
    if (
      input.goalMarkdown === undefined &&
      input.groups === undefined &&
      input.timeline === undefined
    ) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: "至少提供 goal / groups / timeline 之一。",
      });
    }
    let timeline = input.timeline;
    if (timeline !== undefined) {
      const roster = yield* store.listMembers(input.swarmId);
      const liveNames = new Set(
        roster.filter((member) => member.status !== "killed").map((member) => member.name),
      );
      const checked = SwarmTimeline.checkSwarmTimeline(timeline, liveNames);
      if (!checked.ok) {
        return yield* new SwarmFailure({ code: checked.code, message: checked.message });
      }
      if (checked.truncated) {
        yield* Effect.logWarning(
          `swarm: 时间线条目超过 ${SwarmTimeline.SWARM_TIMELINE_MAX_ENTRIES} 条，已保留最后 ${SwarmTimeline.SWARM_TIMELINE_MAX_ENTRIES} 条。`,
        );
      }
      timeline = checked.timeline;
    }
    const overview = yield* store.upsertOverview({
      swarmId: input.swarmId,
      ...(input.goalMarkdown === undefined ? {} : { goalMarkdown: input.goalMarkdown }),
      ...(input.groups === undefined ? {} : { groups: input.groups }),
      ...(timeline === undefined ? {} : { timeline }),
    });
    yield* publish({ type: "overview.updated", swarmId: input.swarmId, overview });
    return overview;
  });

  const pause = Effect.fn("SwarmService.pause")(function* (input: {
    readonly swarmId: SwarmId;
    readonly reason: SwarmHaltReason;
  }) {
    yield* store.updateSwarm({
      swarmId: input.swarmId,
      status: "paused",
      haltedReason: input.reason,
    });
    yield* breaker.cancelAll(input.swarmId);
    return yield* updateSwarmRecord(yield* requireSwarm(input.swarmId));
  });

  const resume = Effect.fn("SwarmService.resume")(function* (swarmId: SwarmId) {
    yield* store.updateSwarm({ swarmId, status: "active", haltedReason: null });
    return yield* updateSwarmRecord(yield* requireSwarm(swarmId));
  });

  const emergencyStop = Effect.fn("SwarmService.emergencyStop")(function* (swarmId: SwarmId) {
    return yield* breaker.emergencyStop({ swarmId, reason: "用户一键急停" });
  });

  const wake = Effect.fn("SwarmService.wake")(function* (input: {
    readonly swarmId: SwarmId;
    readonly memberName: string;
    readonly mode: "queue" | "steer";
  }) {
    const swarm = yield* requireSwarm(input.swarmId);
    const roster = yield* store.listMembers(swarm.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new SwarmFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在。`,
      });
    }
    yield* breaker.reserveTurn({ swarm, memberName: member.name });
    let committed = false;
    return yield* wakes
      .wake({
        swarm,
        member,
        mode: input.mode,
        commitTurn: () => {
          committed = true;
        },
      })
      .pipe(Effect.onError(() => (committed ? Effect.void : breaker.refundTurn(swarm.id))));
  });

  const killMember = Effect.fn("SwarmService.killMember")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly memberName: string;
    readonly reason?: string;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    const swarm = yield* requireSwarm(input.swarmId);
    const roster = yield* store.listMembers(swarm.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new SwarmFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在。`,
      });
    }
    if (input.caller.kind === "member") {
      if (input.caller.member.id !== member.id) {
        return yield* new SwarmFailure({
          code: "not_coordinator",
          message: "成员只能结束自己。",
        });
      }
    } else if (input.caller.kind === "thread") {
      return yield* new SwarmFailure({ code: "not_member", message: "你尚未加入任何 Swarm。" });
    }
    if (member.workspace === "worktree" && member.mergedAt == null && input.reason !== "force") {
      return yield* new SwarmFailure({
        code: "member_unmerged",
        message: `成员 ${member.name} 的改动尚未合流，需 reason: "force" 才能结束。`,
      });
    }
    yield* breaker.cancelWake({ swarmId: swarm.id, memberName: member.name });
    if (member.childThreadId !== null) {
      yield* threads
        .interruptThread({
          projectId: swarm.projectId,
          commandId: CommandId.make(`swarm-kill-${swarm.id}-${member.id}`),
          threadId: member.childThreadId,
          reason: input.reason ?? "成员被结束",
        })
        .pipe(Effect.ignore);
    }
    yield* store.updateMember({ memberId: member.id, status: "killed", mergeStartedAt: null });
    yield* appendMessage({
      swarm,
      sender: "system",
      memberId: member.id,
      mentions: [],
      body: `成员 ${member.name} 已被结束。`,
      kind: "system",
      autoMirrored: false,
    });
    if (member.childThreadId !== null) registry.untrackThread(member.childThreadId);
    const updated = yield* store.listMembers(swarm.id);
    const next = updated.find((candidate) => candidate.id === member.id);
    if (next !== undefined) {
      registry.updateMember(next);
      yield* publish({ type: "member.updated", member: next });
    }
    return updated;
  });

  const switchModel = Effect.fn("SwarmService.switchModel")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly memberName: string;
    readonly target: SwarmMcpTarget;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    yield* requireCoordinator(input.caller, input.swarmId);
    const swarm = yield* requireMutableSwarm(input.swarmId);
    const roster = yield* store.listMembers(swarm.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new SwarmFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在或已结束。`,
      });
    }
    const memberId = member.id;
    return yield* wakes.withMemberTurnLock(
      memberId,
      Effect.gen(function* () {
        const latestSwarm = yield* requireMutableSwarm(swarm.id);
        const current = (yield* store.listMembers(latestSwarm.id)).find(
          (candidate) => candidate.id === memberId,
        );
        if (!current || current.status === "killed")
          return yield* new SwarmFailure({ code: "not_found", message: "成员不存在或已结束。" });
        if (current.status === "working" || current.status === "pending") {
          return yield* new SwarmFailure({
            code: "member_busy",
            message: `成员 ${current.name} 正在工作，请等它停驻后再切换。`,
          });
        }
        if (current.childThreadId === null) {
          return yield* new SwarmFailure({
            code: "invalid_request",
            message: `成员 ${current.name} 还没有分配线程，无法切换模型。`,
          });
        }
        const parent = yield* loadProjection(latestSwarm.parentThreadId);
        const route = yield* SwarmRouterGuard.validateTarget(
          {
            role: current.role,
            providerInstanceId: input.target.providerInstanceId,
            model: input.target.model,
            ...(input.target.options === undefined ? {} : { options: input.target.options }),
          },
          {
            providerInstanceId: parent.thread.modelSelection.instanceId,
            model: parent.thread.modelSelection.model,
          },
        );
        const selection: ModelSelection = {
          instanceId: route.providerInstanceId,
          model: route.model,
          options: [...route.options],
        };
        const currentSelection: ModelSelection = {
          instanceId: current.providerInstanceId,
          model: current.model,
          options: current.options,
        };
        if (modelSelectionsEqual(currentSelection, selection)) {
          return yield* new SwarmFailure({
            code: "invalid_request",
            message: "目标模型与成员当前模型相同。",
          });
        }
        const commandId = CommandId.make(yield* randomUuidV4);
        const threadId = current.childThreadId;
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            yield* threads
              .dispatch({
                type: modelSelectionCommandType(current.providerInstanceId, selection),
                commandId,
                threadId,
                modelSelection: selection,
              })
              .pipe(
                restore,
                Effect.mapError(
                  (cause) =>
                    new SwarmFailure({
                      code: "invalid_request",
                      message: `切换成员 ${current.name} 的模型失败：${cause.message}`,
                      cause,
                    }),
                ),
              );
            yield* store.updateMember({
              memberId: current.id,
              providerInstanceId: route.providerInstanceId,
              model: route.model,
              options: route.options,
            });
            const updated = (yield* store.listMembers(swarm.id)).find(
              (candidate) => candidate.id === current.id,
            );
            const next = updated ?? {
              ...current,
              providerInstanceId: route.providerInstanceId,
              model: route.model,
              options: [...route.options],
            };
            registry.updateMember(next);
            yield* publish({ type: "member.updated", member: next });
            yield* appendMessage({
              swarm,
              sender: "system",
              memberId: current.id,
              mentions: [],
              body: `成员 ${current.name} 的模型由 ${current.providerInstanceId}/${current.model} 切换为 ${route.providerInstanceId}/${route.model}。`,
              kind: "system",
              autoMirrored: false,
            });
            return next;
          }),
        );
      }),
    );
  });

  const memberDiff = Effect.fn("SwarmService.memberDiff")(function* (input: {
    readonly caller: SwarmCaller;
    readonly swarmId: SwarmId;
    readonly memberName: string;
  }) {
    yield* requireSameSwarm(input.caller, input.swarmId);
    yield* requireCoordinator(input.caller, input.swarmId);
    const swarm = yield* requireSwarm(input.swarmId);
    const roster = yield* store.listMembers(swarm.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new SwarmFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在或已结束。`,
      });
    }
    if (member.workspace !== "worktree" || member.worktreePath === null) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: `成员 ${member.name} 没有独立的 worktree，无法审阅改动。`,
      });
    }
    const preview = yield* review
      .getDiffPreview({
        cwd: member.worktreePath,
        ...(member.baseRef === null ? {} : { baseRef: member.baseRef }),
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new SwarmFailure({
              code: "invalid_request",
              message: `读取成员 ${member.name} 的改动失败。`,
              cause,
            }),
        ),
      );
    const branch =
      member.baseRef != null && member.baseRef !== "HEAD"
        ? preview.sources.find(
            (source) => source.kind === "branch-range" && source.mergeBase !== undefined,
          )
        : undefined;
    const selected = branch ?? preview.sources.find((source) => source.kind === "working-tree");
    if (selected?.files === undefined) {
      return yield* new SwarmFailure({
        code: "invalid_request",
        message: "无法取得完整文件清单，请直接在成员 worktree 中审阅改动。",
      });
    }
    const files = selected.files.map(({ path, additions, deletions }) => ({
      path,
      additions,
      deletions,
    }));
    const rawPatch = selected.diff;
    return {
      memberName: member.name,
      baseRef: member.baseRef ?? null,
      files,
      patch: rawPatch.slice(0, 20000),
      truncated: rawPatch.length > 20000 || selected.truncated,
    } satisfies SwarmMemberDiff;
  });

  const mergeLocks = new Map<SwarmId, Semaphore.Semaphore>();

  const mergeControl = Effect.fn("SwarmService.mergeControl")(
    function* (input: {
      readonly caller: SwarmCaller;
      readonly swarmId: SwarmId;
      readonly memberName: string;
      readonly action: "begin" | "done" | "abort";
    }) {
      yield* requireSameSwarm(input.caller, input.swarmId);
      yield* requireCoordinator(input.caller, input.swarmId);
      const swarm = yield* requireMutableSwarm(input.swarmId);
      const roster = yield* store.listMembers(swarm.id);
      const member = roster.find(
        (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
      );
      if (member === undefined) {
        return yield* new SwarmFailure({
          code: "not_found",
          message: `成员 ${input.memberName} 不存在或已结束。`,
        });
      }
      if (member.workspace !== "worktree" || member.worktreePath === null) {
        return yield* new SwarmFailure({
          code: "invalid_request",
          message: `成员 ${member.name} 没有独立的 worktree，无法合流。`,
        });
      }
      const now = yield* DateTime.now;
      let body: string;
      if (input.action === "begin") {
        if (member.status === "working") {
          return yield* new SwarmFailure({
            code: "member_busy",
            message: `成员 ${member.name} 正在工作，请等它停驻后再开始合流。`,
          });
        }
        if (member.mergeStartedAt != null) {
          return yield* new SwarmFailure({
            code: "member_busy",
            message: `成员 ${member.name} 已在合流中。`,
          });
        }
        const other = roster.find(
          (candidate) =>
            candidate.id !== member.id &&
            candidate.status !== "killed" &&
            candidate.mergeStartedAt != null,
        );
        if (other !== undefined) {
          return yield* new SwarmFailure({
            code: "member_busy",
            message: `成员 ${other.name} 正在合流，同一时间只允许一个成员合流。`,
          });
        }
        yield* store.updateMember({ memberId: member.id, mergeStartedAt: now });
        body = `成员 ${member.name} 开始合流。`;
      } else if (input.action === "done") {
        if (member.mergeStartedAt == null) {
          return yield* new SwarmFailure({
            code: "invalid_request",
            message: `成员 ${member.name} 不在合流中。`,
          });
        }
        yield* store.updateMember({
          memberId: member.id,
          mergeStartedAt: null,
          mergedAt: now,
        });
        body = `成员 ${member.name} 已完成合流。`;
      } else {
        if (member.mergeStartedAt == null) {
          return yield* new SwarmFailure({
            code: "invalid_request",
            message: `成员 ${member.name} 不在合流中。`,
          });
        }
        yield* store.updateMember({ memberId: member.id, mergeStartedAt: null });
        body = `成员 ${member.name} 已放弃合流。`;
      }
      yield* appendMessage({
        swarm,
        sender: "system",
        memberId: member.id,
        mentions: [],
        body,
        kind: "system",
        autoMirrored: false,
      });
      const updated = yield* store.listMembers(swarm.id);
      const next = updated.find((candidate) => candidate.id === member.id);
      if (next !== undefined) {
        registry.updateMember(next);
        yield* publish({ type: "member.updated", member: next });
      }
      return updated;
    },
    (effect, input) =>
      Effect.suspend(() => {
        let lock = mergeLocks.get(input.swarmId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          mergeLocks.set(input.swarmId, lock);
        }
        return lock.withPermits(1)(effect);
      }),
  );

  const subscribe = (swarmId: SwarmId): Stream.Stream<SwarmStreamEvent, SwarmFailure> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const updates = yield* events.subscribe(swarmId);
        const snapshot = yield* get(swarmId);
        return Stream.concat(Stream.make({ type: "snapshot" as const, snapshot }), updates);
      }),
    );

  return SwarmService.of({
    resolveCaller,
    init,
    rename,
    get,
    list,
    addMembers,
    post,
    readBoard,
    updateOverview,
    pause,
    resume,
    emergencyStop,
    wake,
    killMember,
    switchModel,
    memberDiff,
    mergeControl,
    subscribe,
  });
});

export const layer: Layer.Layer<
  SwarmService,
  never,
  | SwarmStore.SwarmStore
  | SwarmRegistry.SwarmRegistry
  | SwarmCircuitBreaker.SwarmCircuitBreaker
  | ThreadManagement.ThreadManagementService
  | ThreadLaunch.ThreadLaunchService
  | ReviewService.ReviewService
  | SwarmEvents.SwarmEvents
  | SwarmWakes.SwarmWakes
  | SwarmReactor.SwarmReactor
> = Layer.effect(SwarmService, make);
