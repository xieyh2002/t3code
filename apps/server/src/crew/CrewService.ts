import * as NodeOS from "node:os";
import { classifyIntent } from "@t3tools/provider-core/server/textGenerationOperations";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  CommandId,
  resolveProjectProviderInstanceEnabled,
  type ModelSelection,
  type ProjectId,
  type Crew,
  CrewFailure,
  type CrewGroup,
  type CrewHaltReason,
  CrewId,
  type CrewMcpMemberSpec,
  type CrewMcpTarget,
  type CrewMember,
  type CrewMemberDiff,
  CrewMemberId,
  CrewMemberName,
  CrewMention,
  type CrewMessage,
  type CrewMessageKind,
  type CrewOverview,
  type CrewRolePreset,
  type CrewSnapshot,
  type CrewStreamEvent,
  type CrewTimelineEntry,
  type CrewWorkspaceMode,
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
import * as CrewCircuitBreaker from "./CrewCircuitBreaker.ts";
import * as CrewEvents from "./CrewEvents.ts";
import * as CrewFork from "./CrewFork.ts";
import * as CrewReactor from "./CrewReactor.ts";
import * as CrewRegistry from "./CrewRegistry.ts";
import * as CrewRouterGuard from "./CrewRouterGuard.ts";
import * as CrewStore from "./CrewStore.ts";
import * as CrewTimeline from "./CrewTimeline.ts";
import * as CrewWakes from "./CrewWakes.ts";
import * as CrewWakePrompt from "./CrewWakePrompt.ts";

export type CrewCaller =
  | { readonly kind: "coordinator"; readonly crewId: CrewId }
  | { readonly kind: "member"; readonly crewId: CrewId; readonly member: CrewMember }
  | { readonly kind: "user" }
  | { readonly kind: "thread"; readonly threadId: ThreadId };

const SNAPSHOT_MESSAGE_LIMIT = 50;

const isCrewMention = Schema.is(CrewMention);
const isCrewMemberName = Schema.is(CrewMemberName);

type CrewBudgetPatch = {
  readonly maxTurns?: number | undefined;
  readonly pairPingPong?: number | undefined;
  readonly maxMembers?: number | undefined;
};

const defaultBudget = Effect.fn("CrewService.defaultBudget")(function* (patch: CrewBudgetPatch) {
  const merged = {
    maxTurns: patch.maxTurns ?? CrewRouterGuard.DEFAULT_BUDGET.maxTurns,
    pairPingPong: patch.pairPingPong ?? CrewRouterGuard.DEFAULT_BUDGET.pairPingPong,
    maxMembers: patch.maxMembers ?? CrewRouterGuard.DEFAULT_BUDGET.maxMembers,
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
    return yield* new CrewFailure({
      code: "invalid_request",
      message: "预算需为整数：maxTurns 1..500、pairPingPong 1..50、maxMembers 1..24。",
    });
  }
  return merged;
});

export class CrewService extends Context.Service<
  CrewService,
  {
    readonly resolveCaller: (threadId: ThreadId) => CrewCaller;
    readonly init: (input: {
      readonly caller: CrewCaller;
      readonly title: string;
      readonly budget?: CrewBudgetPatch;
      readonly goal?: string;
    }) => Effect.Effect<Crew, CrewFailure>;
    readonly rename: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly title: string;
    }) => Effect.Effect<Crew, CrewFailure>;
    readonly get: (crewId: CrewId) => Effect.Effect<CrewSnapshot, CrewFailure>;
    readonly list: (input: {
      readonly projectId?: ProjectId | undefined;
      readonly parentThreadId?: ThreadId | undefined;
    }) => Effect.Effect<ReadonlyArray<Crew>, CrewFailure>;
    readonly addMembers: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly members: ReadonlyArray<CrewMcpMemberSpec>;
    }) => Effect.Effect<ReadonlyArray<CrewMember>, CrewFailure>;
    readonly post: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly body: string;
      readonly mentions: ReadonlyArray<CrewMention>;
      readonly kind?: CrewMessageKind;
      readonly steerMember?: string;
    }) => Effect.Effect<
      {
        readonly message: CrewMessage;
        readonly wakes: ReadonlyArray<{
          readonly memberName: string;
          readonly delivery: "started" | "queued" | "steered" | "restarted";
        }>;
      },
      CrewFailure
    >;
    readonly readBoard: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly afterSeq?: number;
      readonly limit?: number;
    }) => Effect.Effect<
      { readonly messages: ReadonlyArray<CrewMessage>; readonly nextSeq: number },
      CrewFailure
    >;
    readonly updateOverview: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly goalMarkdown?: string;
      readonly groups?: ReadonlyArray<CrewGroup>;
      readonly timeline?: ReadonlyArray<CrewTimelineEntry>;
    }) => Effect.Effect<CrewOverview, CrewFailure>;
    readonly pause: (input: {
      readonly crewId: CrewId;
      readonly reason: CrewHaltReason;
    }) => Effect.Effect<Crew, CrewFailure>;
    readonly resume: (crewId: CrewId) => Effect.Effect<Crew, CrewFailure>;
    readonly emergencyStop: (crewId: CrewId) => Effect.Effect<Crew, CrewFailure>;
    readonly wake: (input: {
      readonly crewId: CrewId;
      readonly memberName: string;
      readonly mode: "queue" | "steer";
    }) => Effect.Effect<
      { readonly delivery: "started" | "queued" | "steered" | "restarted" },
      CrewFailure
    >;
    readonly killMember: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly memberName: string;
      readonly reason?: string;
    }) => Effect.Effect<ReadonlyArray<CrewMember>, CrewFailure>;
    readonly switchModel: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly memberName: string;
      readonly target: CrewMcpTarget;
    }) => Effect.Effect<CrewMember, CrewFailure>;
    readonly memberDiff: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly memberName: string;
    }) => Effect.Effect<CrewMemberDiff, CrewFailure>;
    readonly mergeControl: (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly memberName: string;
      readonly action: "begin" | "done" | "abort";
    }) => Effect.Effect<ReadonlyArray<CrewMember>, CrewFailure>;
    readonly subscribe: (crewId: CrewId) => Stream.Stream<CrewStreamEvent, CrewFailure>;
  }
>()("t3/crew/CrewService") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const generation = yield* TextGeneration.TextGeneration;
  const readSettings = settings.getSettings.pipe(
    Effect.mapError(
      (cause) => new CrewFailure({ code: "not_available", message: "无法读取 Crew 设置。", cause }),
    ),
  );
  const store = yield* CrewStore.CrewStore;
  const registry = yield* CrewRegistry.CrewRegistry;
  const breaker = yield* CrewCircuitBreaker.CrewCircuitBreaker;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const review = yield* ReviewService.ReviewService;
  const events = yield* CrewEvents.CrewEvents;
  const reactor = yield* CrewReactor.CrewReactor;
  const wakes = yield* CrewWakes.CrewWakes;

  const publish = (event: CrewStreamEvent) => events.publish(event).pipe(Effect.ignore);

  const logUnavailable = (message: string) => Effect.logWarning(`crew: ${message}`);

  const resolveCaller = (threadId: ThreadId): CrewCaller => {
    const participant = registry.resolve(threadId);
    if (participant === null) return { kind: "thread", threadId };
    if (participant.kind === "coordinator") {
      return { kind: "coordinator", crewId: participant.crew.id };
    }
    return { kind: "member", crewId: participant.crew.id, member: participant.member };
  };

  const callerCrewId = (caller: CrewCaller): CrewId | null => {
    if (caller.kind === "coordinator" || caller.kind === "member") return caller.crewId;
    return null;
  };

  const requireCrew = Effect.fn("CrewService.requireCrew")(function* (crewId: CrewId) {
    const crew = yield* store.getCrew(crewId);
    if (crew === null) {
      return yield* new CrewFailure({ code: "not_found", message: "Crew 不存在。" });
    }
    return crew;
  });

  const requireMutableCrew = Effect.fn("CrewService.requireMutableCrew")(function* (
    crewId: CrewId,
  ) {
    const crew = yield* requireCrew(crewId);
    if (crew.status === "stopped" || crew.status === "completed") {
      return yield* new CrewFailure({ code: "crew_halted", message: "Crew 已结束。" });
    }
    return crew;
  });

  const requireSameCrew = Effect.fn("CrewService.requireSameCrew")(function* (
    caller: CrewCaller,
    crewId: CrewId,
  ) {
    if (caller.kind === "user") return;
    const own = callerCrewId(caller);
    if (own === null) {
      return yield* new CrewFailure({
        code: "not_member",
        message: "你尚未加入任何 Crew。",
      });
    }
    if (own !== crewId) {
      return yield* new CrewFailure({ code: "not_member", message: "该 Crew 不属于你。" });
    }
  });

  const requireCoordinator = Effect.fn("CrewService.requireCoordinator")(function* (
    caller: CrewCaller,
    crewId: CrewId,
  ) {
    if (caller.kind === "coordinator" && caller.crewId === crewId) return;
    if (caller.kind === "user") return;
    return yield* new CrewFailure({
      code: "not_coordinator",
      message: "该操作仅 Coordinator 可执行。",
    });
  });

  const loadProjection = Effect.fn("CrewService.loadProjection")(function* (threadId: ThreadId) {
    return yield* threads.getThreadProjection(threadId).pipe(
      Effect.mapError(
        (cause) =>
          new CrewFailure({
            code: "invalid_request",
            message: "父线程不存在或不可读。",
            cause,
          }),
      ),
    );
  });

  const snapshotOf = Effect.fn("CrewService.snapshotOf")(function* (crew: Crew) {
    const overview = (yield* store.getOverview(crew.id)) ?? {
      revision: 1,
      goalMarkdown: "",
      groups: [],
      timeline: [],
      updatedAt: crew.createdAt,
    };
    const members = yield* store.listMembers(crew.id);
    const latest = yield* store.latestMessageSeq(crew.id);
    const messages = yield* store.readMessages({
      crewId: crew.id,
      afterSeq: Math.max(0, latest - SNAPSHOT_MESSAGE_LIMIT),
      limit: SNAPSHOT_MESSAGE_LIMIT,
    });
    return { crew, overview, members, messages, nextSeq: latest + 1 };
  });

  const appendMessage = Effect.fn("CrewService.appendMessage")(function* (input: {
    readonly crew: Crew;
    readonly sender: string;
    readonly memberId: CrewMemberId | null;
    readonly mentions: ReadonlyArray<CrewMention>;
    readonly body: string;
    readonly kind: CrewMessageKind;
    readonly autoMirrored: boolean;
  }) {
    const message = yield* store.appendMessage({
      crewId: input.crew.id,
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

  const updateCrewRecord = Effect.fn("CrewService.updateCrewRecord")(function* (crew: Crew) {
    const next = yield* requireCrew(crew.id);
    registry.updateCrew(next);
    yield* publish({ type: "crew.updated", crew: next });
    return next;
  });

  const init = Effect.fn("CrewService.init")(function* (input: {
    readonly caller: CrewCaller;
    readonly title: string;
    readonly budget?: CrewBudgetPatch;
    readonly goal?: string;
  }) {
    if (input.caller.kind !== "thread" || registry.isParticipant(input.caller.threadId)) {
      return yield* new CrewFailure({
        code: "invalid_request",
        message: "该线程已在 Crew 中，不能再次初始化。",
      });
    }
    if (input.title.trim().length === 0) {
      return yield* new CrewFailure({ code: "invalid_request", message: "缺少 title。" });
    }
    const projection = yield* loadProjection(input.caller.threadId);
    const budget = yield* defaultBudget(input.budget ?? {});
    const now = yield* DateTime.now;
    const crew: Crew = {
      id: CrewId.make(yield* randomUuidV4),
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
    yield* store.insertCrew(crew, 0);
    yield* store.upsertOverview({
      crewId: crew.id,
      goalMarkdown: input.goal ?? "",
    });
    registry.trackCrew(crew);
    yield* publish({ type: "snapshot", snapshot: yield* snapshotOf(crew) });
    return crew;
  });

  const rename = Effect.fn("CrewService.rename")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly title: string;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    yield* requireCoordinator(input.caller, input.crewId);
    if (input.title.trim().length === 0) {
      return yield* new CrewFailure({ code: "invalid_request", message: "缺少 title。" });
    }
    yield* store.updateCrew({ crewId: input.crewId, title: input.title });
    return yield* updateCrewRecord(yield* requireCrew(input.crewId));
  });

  const get = Effect.fn("CrewService.get")(function* (crewId: CrewId) {
    return yield* snapshotOf(yield* requireCrew(crewId));
  });

  const list = Effect.fn("CrewService.list")(function* (input: {
    readonly projectId?: ProjectId | undefined;
    readonly parentThreadId?: ThreadId | undefined;
  }) {
    return yield* store.listCrews(input);
  });

  const creationLocks = new Map<CrewId, Semaphore.Semaphore>();

  const assistantTexts = (
    messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
  ): ReadonlyArray<string> =>
    messages
      .filter((message) => message.role === "assistant")
      .map((message) => message.text.trim())
      .filter((text) => text.length > 0);

  const memberStatusLine = (member: CrewMember): string =>
    `状态：${member.status}；已用轮次：${member.turnsUsed}；工作区：${
      member.workspace === "worktree" ? "独立 worktree" : "共享工作区"
    }`;

  const forkSummaryFor = Effect.fn("CrewService.forkSummaryFor")(function* (input: {
    readonly crew: Crew;
    readonly spec: CrewMcpMemberSpec;
    readonly roster: ReadonlyArray<CrewMember>;
    readonly forkFrom: string;
  }) {
    const { crew, spec, roster, forkFrom } = input;
    if (forkFrom === spec.name) {
      return yield* new CrewFailure({
        code: "invalid_request",
        message: "forkFrom 不能是成员自己。",
      });
    }
    const overview = yield* store.getOverview(crew.id);
    if (forkFrom === "coordinator") {
      const snapshot = yield* threads.getThreadSnapshot(crew.parentThreadId).pipe(
        Effect.mapError(
          (cause) =>
            new CrewFailure({
              code: "invalid_request",
              message: "Coordinator 线程快照不可读，无法继承上下文。",
              cause,
            }),
        ),
      );

      return {
        forkFrom,
        summary: CrewFork.buildForkSummary({
          sourceName: "coordinator",
          task: overview?.goalMarkdown,
          updates: yield* store.recentPosts(crew.id, "coordinator", CrewFork.FORK_BOARD_POST_LIMIT),
          outputs: assistantTexts(snapshot.projection.messages),
          status: `Coordinator 线程：${crew.parentThreadId}`,
        }),
      };
    }
    const source = roster.find((member) => member.name === forkFrom && member.status !== "killed");
    if (source === undefined) {
      return yield* new CrewFailure({
        code: "not_found",
        message: `forkFrom 指向的成员 ${forkFrom} 不存在或已结束。`,
      });
    }
    if (source.childThreadId === null) {
      return yield* new CrewFailure({
        code: "invalid_request",
        message: `成员 ${source.name} 还没有分配线程，无法继承上下文。`,
      });
    }
    const snapshot = yield* threads.getThreadSnapshot(source.childThreadId).pipe(
      Effect.mapError(
        (cause) =>
          new CrewFailure({
            code: "invalid_request",
            message: `成员 ${source.name} 的线程快照不可读，无法继承上下文。`,
            cause,
          }),
      ),
    );
    return {
      forkFrom,
      summary: CrewFork.buildForkSummary({
        sourceName: source.name,
        task: yield* store.firstBrief(source.id),
        updates: yield* store.recentPosts(crew.id, source.name, CrewFork.FORK_BOARD_POST_LIMIT),
        outputs: assistantTexts(snapshot.projection.messages),
        status: memberStatusLine(source),
      }),
    };
  });

  const addMembers = Effect.fn("CrewService.addMembers")(
    function* (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly members: ReadonlyArray<CrewMcpMemberSpec>;
    }) {
      yield* requireSameCrew(input.caller, input.crewId);
      yield* requireCoordinator(input.caller, input.crewId);
      const crew = yield* requireMutableCrew(input.crewId);
      if (crew.status !== "active") {
        return yield* new CrewFailure({ code: "crew_halted", message: "Crew 已暂停或结束。" });
      }
      const parent = yield* loadProjection(crew.parentThreadId);
      const roster = yield* store.listMembers(crew.id);
      const live = roster.filter((member) => member.status !== "killed");
      if (live.length + input.members.length > crew.budget.maxMembers) {
        return yield* new CrewFailure({
          code: "invalid_request",
          message: `成员数超过上限 ${crew.budget.maxMembers}。`,
        });
      }
      const config = yield* readSettings;
      const routing = config.crewRouting;
      const seenNames = new Set(roster.map((member) => member.name));
      const baseRefName = parent.thread.branch ?? "HEAD";
      const validated: Array<{
        readonly spec: CrewMcpMemberSpec;
        readonly route: CrewRouterGuard.CrewRoute;
        readonly workspace: CrewWorkspaceMode;
        readonly forkFrom?: string;
        readonly forkSummary?: string;
      }> = [];
      for (const spec of input.members) {
        if (!isCrewMemberName(spec.name)) {
          return yield* new CrewFailure({
            code: "invalid_request",
            message: `花名 ${spec.name} 不合法。`,
          });
        }
        if (seenNames.has(spec.name)) {
          return yield* new CrewFailure({
            code: "name_taken",
            message: `花名 ${spec.name} 已被占用。`,
          });
        }
        seenNames.add(spec.name);
        let selection = routing?.defaultModel;
        if (routing && routing.rules.length > 0) {
          const judge = routing.judge ?? parent.thread.modelSelection;
          if (!resolveProjectProviderInstanceEnabled(config, crew.projectId, judge.instanceId)) {
            return yield* new CrewFailure({
              code: "not_available",
              message: "此项目未启用意图判断模型。",
            });
          }
          const { choice } = yield* classifyIntent(generation, {
            cwd: parent.thread.worktreePath ?? NodeOS.tmpdir(),
            projectId: crew.projectId,
            modelSelection: judge,
            task: spec.task,
            intents: routing.rules.map((rule) => rule.intent),
          }).pipe(
            Effect.timeout("60 seconds"),
            Effect.mapError(
              (cause) =>
                new CrewFailure({
                  code: "not_available",
                  message: "意图判断失败，请检查判断模型后重试。",
                  cause,
                }),
            ),
          );
          if (!Number.isInteger(choice) || choice < 0 || choice > routing.rules.length) {
            return yield* new CrewFailure({
              code: "invalid_request",
              message: "判断模型返回了无效的意图编号。",
            });
          }
          if (choice > 0) selection = routing.rules[choice - 1]?.selection;
        }
        const route = selection
          ? yield* CrewRouterGuard.validateTarget({
              role: spec.preset
                ? CrewRouterGuard.PRESETS[spec.preset].role
                : (spec.target?.role ?? "general"),
              providerInstanceId: selection.instanceId,
              model: selection.model,
              options: selection.options ?? [],
            })
          : yield* CrewRouterGuard.resolveRoute({ spec });
        const workspace =
          spec.workspace ??
          (spec.preset === undefined ? "worktree" : CrewRouterGuard.defaultWorkspace[spec.preset]);
        const inherited =
          spec.forkFrom === undefined
            ? undefined
            : yield* forkSummaryFor({
                crew,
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

      const created: Array<CrewMember> = [];
      for (const entry of validated) {
        const label =
          entry.spec.preset === undefined
            ? "自定义"
            : CrewWakePrompt.PRESET_LABELS[entry.spec.preset as CrewRolePreset];
        let workspace = entry.workspace;
        let workspaceStrategy: ThreadLaunch.ThreadLaunchWorkspaceStrategy =
          workspace === "worktree"
            ? { type: "worktree", baseRef: baseRefName, startFromOrigin: false }
            : { type: "root" };
        let downgraded = false;
        if (workspaceStrategy.type === "worktree") {
          const check = yield* launches
            .checkWorktreeBase({ projectId: crew.projectId, workspaceStrategy })
            .pipe(
              Effect.matchEffect({
                onSuccess: () => Effect.succeed(null),
                onFailure: (error) =>
                  error._tag === "ThreadLaunchNotRepositoryError"
                    ? Effect.succeed(error)
                    : Effect.fail(
                        new CrewFailure({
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
        const initialText = CrewWakePrompt.brief({
          title: crew.title,
          name: entry.spec.name,
          presetLabel: label,
          task: entry.spec.task,
          workspaceLabel: workspace === "worktree" ? "独立 worktree" : "共享工作区",
          ...(entry.forkSummary === undefined ? {} : { forkSummary: entry.forkSummary }),
        });
        if (routing?.rules.length && (yield* requireMutableCrew(crew.id)).status !== "active") {
          return yield* new CrewFailure({
            code: "crew_halted",
            message: "意图判断期间 Crew 已暂停。",
          });
        }
        const launch = yield* launches
          .launch({
            commandId: CommandId.make(yield* randomUuidV4),
            projectId: crew.projectId,
            crewParentThreadId: crew.parentThreadId,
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
                new CrewFailure({
                  code: "invalid_request",
                  message: `启动成员 ${entry.spec.name} 失败。`,
                  cause,
                }),
            ),
          );
        const member: CrewMember = {
          id: CrewMemberId.make(yield* randomUuidV4),
          crewId: crew.id,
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
          crew,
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
            crew,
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
            crew,
            sender: "system",
            memberId: member.id,
            mentions: [],
            body: `成员 ${member.name} 的工作区已降级为共享工作区：父目录不是 Git 仓库。`,
            kind: "system",
            autoMirrored: false,
          });
        }
        yield* reactor.compensateStart({ crew, member, wakeSeq: brief.seq });
        created.push({ ...member });
      }
      return created;
    },
    (effect, input) =>
      Effect.suspend(() => {
        let lock = creationLocks.get(input.crewId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          creationLocks.set(input.crewId, lock);
        }
        return lock.withPermits(1)(effect);
      }),
  );

  const post = Effect.fn("CrewService.post")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly body: string;
    readonly mentions: ReadonlyArray<CrewMention>;
    readonly kind?: CrewMessageKind;
    readonly steerMember?: string;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    if (input.body.trim().length === 0) {
      return yield* new CrewFailure({ code: "invalid_request", message: "缺少 body。" });
    }
    const crew = yield* requireCrew(input.crewId);
    if (crew.status !== "active") {
      return yield* new CrewFailure({ code: "crew_halted", message: "Crew 已暂停或结束。" });
    }
    const roster = yield* store.listMembers(crew.id);
    const live = roster.filter((member) => member.status !== "killed");
    const memberSender = input.caller.kind === "member" ? input.caller.member : undefined;
    const sender =
      memberSender === undefined
        ? input.caller.kind === "coordinator"
          ? "coordinator"
          : "user"
        : memberSender.name;
    for (const mention of input.mentions) {
      if (!isCrewMention(mention)) {
        return yield* new CrewFailure({
          code: "invalid_request",
          message: `非法 mention：${mention}`,
        });
      }
      if (
        mention !== "all" &&
        mention !== "coordinator" &&
        !live.some((member) => member.name === mention)
      ) {
        return yield* new CrewFailure({
          code: "not_found",
          message: `成员 ${mention} 不存在。`,
        });
      }
    }
    const message = yield* appendMessage({
      crew,
      sender,
      memberId: memberSender?.id ?? null,
      mentions: input.mentions,
      body: input.body,
      kind: input.kind ?? "chat",
      autoMirrored: false,
    });
    const targetMap = new Map<string, CrewMember>();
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
        crewId: crew.id,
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
        yield* breaker.checkPair({ crew, from: sender, to: target.name });
      if (input.steerMember === target.name) {
        const result = yield* wake({ crewId: crew.id, memberName: target.name, mode: "steer" });
        wakes.push({ memberName: target.name, delivery: result.delivery });
        continue;
      }
      yield* breaker.scheduleWake({
        crewId: crew.id,
        memberName: target.name,
      });
      wakes.push({ memberName: target.name, delivery: "queued" });
    }
    if (input.mentions.includes("coordinator") || input.mentions.includes("all")) {
      if (sender !== "coordinator") {
        yield* breaker.scheduleWake({ crewId: crew.id, memberName: "coordinator" });
        wakes.push({ memberName: "coordinator", delivery: "queued" });
      }
    }
    return { message, wakes };
  });

  const readBoard = Effect.fn("CrewService.readBoard")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly afterSeq?: number;
    readonly limit?: number;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    const crew = yield* requireCrew(input.crewId);
    const cursor =
      input.caller.kind === "member"
        ? yield* store.memberBoardCursor(input.caller.member.id)
        : yield* store.coordinatorCursor(crew.id);
    const messages = yield* store.readMessages({
      crewId: crew.id,
      afterSeq: input.afterSeq ?? cursor,
      limit: input.limit ?? SNAPSHOT_MESSAGE_LIMIT,
    });
    const last = messages.at(-1);
    if (last !== undefined) {
      if (input.caller.kind === "member") {
        yield* store.updateMember({ memberId: input.caller.member.id, boardCursorSeq: last.seq });
      } else {
        yield* store.updateCrew({ crewId: crew.id, coordinatorCursorSeq: last.seq });
      }
    }
    return { messages, nextSeq: (last?.seq ?? cursor) + 1 };
  });

  const updateOverview = Effect.fn("CrewService.updateOverview")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly goalMarkdown?: string;
    readonly groups?: ReadonlyArray<CrewGroup>;
    readonly timeline?: ReadonlyArray<CrewTimelineEntry>;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    yield* requireCoordinator(input.caller, input.crewId);
    if (
      input.goalMarkdown === undefined &&
      input.groups === undefined &&
      input.timeline === undefined
    ) {
      return yield* new CrewFailure({
        code: "invalid_request",
        message: "至少提供 goal / groups / timeline 之一。",
      });
    }
    let timeline = input.timeline;
    if (timeline !== undefined) {
      const roster = yield* store.listMembers(input.crewId);
      const liveNames = new Set(
        roster.filter((member) => member.status !== "killed").map((member) => member.name),
      );
      const checked = CrewTimeline.checkCrewTimeline(timeline, liveNames);
      if (!checked.ok) {
        return yield* new CrewFailure({ code: checked.code, message: checked.message });
      }
      if (checked.truncated) {
        yield* Effect.logWarning(
          `crew: 时间线条目超过 ${CrewTimeline.CREW_TIMELINE_MAX_ENTRIES} 条，已保留最后 ${CrewTimeline.CREW_TIMELINE_MAX_ENTRIES} 条。`,
        );
      }
      timeline = checked.timeline;
    }
    const overview = yield* store.upsertOverview({
      crewId: input.crewId,
      ...(input.goalMarkdown === undefined ? {} : { goalMarkdown: input.goalMarkdown }),
      ...(input.groups === undefined ? {} : { groups: input.groups }),
      ...(timeline === undefined ? {} : { timeline }),
    });
    yield* publish({ type: "overview.updated", crewId: input.crewId, overview });
    return overview;
  });

  const pause = Effect.fn("CrewService.pause")(function* (input: {
    readonly crewId: CrewId;
    readonly reason: CrewHaltReason;
  }) {
    yield* store.updateCrew({
      crewId: input.crewId,
      status: "paused",
      haltedReason: input.reason,
    });
    yield* breaker.cancelAll(input.crewId);
    return yield* updateCrewRecord(yield* requireCrew(input.crewId));
  });

  const resume = Effect.fn("CrewService.resume")(function* (crewId: CrewId) {
    yield* store.updateCrew({ crewId, status: "active", haltedReason: null });
    return yield* updateCrewRecord(yield* requireCrew(crewId));
  });

  const emergencyStop = Effect.fn("CrewService.emergencyStop")(function* (crewId: CrewId) {
    return yield* breaker.emergencyStop({ crewId, reason: "用户一键急停" });
  });

  const wake = Effect.fn("CrewService.wake")(function* (input: {
    readonly crewId: CrewId;
    readonly memberName: string;
    readonly mode: "queue" | "steer";
  }) {
    const crew = yield* requireCrew(input.crewId);
    const roster = yield* store.listMembers(crew.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new CrewFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在。`,
      });
    }
    yield* breaker.reserveTurn({ crew, memberName: member.name });
    let committed = false;
    return yield* wakes
      .wake({
        crew,
        member,
        mode: input.mode,
        commitTurn: () => {
          committed = true;
        },
      })
      .pipe(Effect.onError(() => (committed ? Effect.void : breaker.refundTurn(crew.id))));
  });

  const killMember = Effect.fn("CrewService.killMember")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly memberName: string;
    readonly reason?: string;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    const crew = yield* requireCrew(input.crewId);
    const roster = yield* store.listMembers(crew.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new CrewFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在。`,
      });
    }
    if (input.caller.kind === "member") {
      if (input.caller.member.id !== member.id) {
        return yield* new CrewFailure({
          code: "not_coordinator",
          message: "成员只能结束自己。",
        });
      }
    } else if (input.caller.kind === "thread") {
      return yield* new CrewFailure({ code: "not_member", message: "你尚未加入任何 Crew。" });
    }
    if (member.workspace === "worktree" && member.mergedAt == null && input.reason !== "force") {
      return yield* new CrewFailure({
        code: "member_unmerged",
        message: `成员 ${member.name} 的改动尚未合流，需 reason: "force" 才能结束。`,
      });
    }
    yield* breaker.cancelWake({ crewId: crew.id, memberName: member.name });
    if (member.childThreadId !== null) {
      yield* threads
        .interruptThread({
          projectId: crew.projectId,
          commandId: CommandId.make(`crew-kill-${crew.id}-${member.id}`),
          threadId: member.childThreadId,
          reason: input.reason ?? "成员被结束",
        })
        .pipe(Effect.ignore);
    }
    yield* store.updateMember({ memberId: member.id, status: "killed", mergeStartedAt: null });
    yield* appendMessage({
      crew,
      sender: "system",
      memberId: member.id,
      mentions: [],
      body: `成员 ${member.name} 已被结束。`,
      kind: "system",
      autoMirrored: false,
    });
    if (member.childThreadId !== null) registry.untrackThread(member.childThreadId);
    const updated = yield* store.listMembers(crew.id);
    const next = updated.find((candidate) => candidate.id === member.id);
    if (next !== undefined) {
      registry.updateMember(next);
      yield* publish({ type: "member.updated", member: next });
    }
    return updated;
  });

  const switchModel = Effect.fn("CrewService.switchModel")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly memberName: string;
    readonly target: CrewMcpTarget;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    yield* requireCoordinator(input.caller, input.crewId);
    const crew = yield* requireMutableCrew(input.crewId);
    const roster = yield* store.listMembers(crew.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new CrewFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在或已结束。`,
      });
    }
    if (input.caller.kind === "coordinator" && (yield* readSettings).crewRouting?.judge) {
      return yield* new CrewFailure({
        code: "forbidden_model",
        message: "已由意图判断模型接管成员模型选择。",
      });
    }
    const memberId = member.id;
    return yield* wakes.withMemberTurnLock(
      memberId,
      Effect.gen(function* () {
        const latestCrew = yield* requireMutableCrew(crew.id);
        const current = (yield* store.listMembers(latestCrew.id)).find(
          (candidate) => candidate.id === memberId,
        );
        if (!current || current.status === "killed")
          return yield* new CrewFailure({ code: "not_found", message: "成员不存在或已结束。" });
        if (current.status === "working" || current.status === "pending") {
          return yield* new CrewFailure({
            code: "member_busy",
            message: `成员 ${current.name} 正在工作，请等它停驻后再切换。`,
          });
        }
        if (current.childThreadId === null) {
          return yield* new CrewFailure({
            code: "invalid_request",
            message: `成员 ${current.name} 还没有分配线程，无法切换模型。`,
          });
        }
        const route = yield* CrewRouterGuard.validateTarget({
          ...input.target,
          role: current.role,
        });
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
          return yield* new CrewFailure({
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
                    new CrewFailure({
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
            const updated = (yield* store.listMembers(crew.id)).find(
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
              crew,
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

  const memberDiff = Effect.fn("CrewService.memberDiff")(function* (input: {
    readonly caller: CrewCaller;
    readonly crewId: CrewId;
    readonly memberName: string;
  }) {
    yield* requireSameCrew(input.caller, input.crewId);
    yield* requireCoordinator(input.caller, input.crewId);
    const crew = yield* requireCrew(input.crewId);
    const roster = yield* store.listMembers(crew.id);
    const member = roster.find(
      (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
    );
    if (member === undefined) {
      return yield* new CrewFailure({
        code: "not_found",
        message: `成员 ${input.memberName} 不存在或已结束。`,
      });
    }
    if (member.workspace !== "worktree" || member.worktreePath === null) {
      return yield* new CrewFailure({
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
            new CrewFailure({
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
      return yield* new CrewFailure({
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
    } satisfies CrewMemberDiff;
  });

  const mergeLocks = new Map<CrewId, Semaphore.Semaphore>();

  const mergeControl = Effect.fn("CrewService.mergeControl")(
    function* (input: {
      readonly caller: CrewCaller;
      readonly crewId: CrewId;
      readonly memberName: string;
      readonly action: "begin" | "done" | "abort";
    }) {
      yield* requireSameCrew(input.caller, input.crewId);
      yield* requireCoordinator(input.caller, input.crewId);
      const crew = yield* requireMutableCrew(input.crewId);
      const roster = yield* store.listMembers(crew.id);
      const member = roster.find(
        (candidate) => candidate.name === input.memberName && candidate.status !== "killed",
      );
      if (member === undefined) {
        return yield* new CrewFailure({
          code: "not_found",
          message: `成员 ${input.memberName} 不存在或已结束。`,
        });
      }
      if (member.workspace !== "worktree" || member.worktreePath === null) {
        return yield* new CrewFailure({
          code: "invalid_request",
          message: `成员 ${member.name} 没有独立的 worktree，无法合流。`,
        });
      }
      const now = yield* DateTime.now;
      let body: string;
      if (input.action === "begin") {
        if (member.status === "working") {
          return yield* new CrewFailure({
            code: "member_busy",
            message: `成员 ${member.name} 正在工作，请等它停驻后再开始合流。`,
          });
        }
        if (member.mergeStartedAt != null) {
          return yield* new CrewFailure({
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
          return yield* new CrewFailure({
            code: "member_busy",
            message: `成员 ${other.name} 正在合流，同一时间只允许一个成员合流。`,
          });
        }
        yield* store.updateMember({ memberId: member.id, mergeStartedAt: now });
        body = `成员 ${member.name} 开始合流。`;
      } else if (input.action === "done") {
        if (member.mergeStartedAt == null) {
          return yield* new CrewFailure({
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
          return yield* new CrewFailure({
            code: "invalid_request",
            message: `成员 ${member.name} 不在合流中。`,
          });
        }
        yield* store.updateMember({ memberId: member.id, mergeStartedAt: null });
        body = `成员 ${member.name} 已放弃合流。`;
      }
      yield* appendMessage({
        crew,
        sender: "system",
        memberId: member.id,
        mentions: [],
        body,
        kind: "system",
        autoMirrored: false,
      });
      const updated = yield* store.listMembers(crew.id);
      const next = updated.find((candidate) => candidate.id === member.id);
      if (next !== undefined) {
        registry.updateMember(next);
        yield* publish({ type: "member.updated", member: next });
      }
      return updated;
    },
    (effect, input) =>
      Effect.suspend(() => {
        let lock = mergeLocks.get(input.crewId);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          mergeLocks.set(input.crewId, lock);
        }
        return lock.withPermits(1)(effect);
      }),
  );

  const subscribe = (crewId: CrewId): Stream.Stream<CrewStreamEvent, CrewFailure> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const updates = yield* events.subscribe(crewId);
        const snapshot = yield* get(crewId);
        return Stream.concat(Stream.make({ type: "snapshot" as const, snapshot }), updates);
      }),
    );

  return CrewService.of({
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
  CrewService,
  never,
  | ServerSettings.ServerSettingsService
  | TextGeneration.TextGeneration
  | CrewStore.CrewStore
  | CrewRegistry.CrewRegistry
  | CrewCircuitBreaker.CrewCircuitBreaker
  | ThreadManagement.ThreadManagementService
  | ThreadLaunch.ThreadLaunchService
  | ReviewService.ReviewService
  | CrewEvents.CrewEvents
  | CrewWakes.CrewWakes
  | CrewReactor.CrewReactor
> = Layer.effect(CrewService, make);
