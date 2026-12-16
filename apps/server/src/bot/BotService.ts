import {
  type Bot,
  type BotAvatarCreateInput,
  type BotAvatarWriteInput,
  type BotCallerTrust,
  type BotDeleteApproval,
  type BotDeleteImpact,
  type BotDetail,
  BotFailure,
  BotId,
  type BotGetInput,
  type BotGetResult,
  type BotListEntry,
  type BotMemoryDocument,
  type BotMemoryFile,
  type BotRole,
  type BotRun,
  BotSlug,
  type BotSnapshot,
  type BotStreamEvent,
  type BotThreadBinding,
  type BotThreadLookup,
  type BotThreadPermissions,
  CommandId,
  type ModelSelection,
  MessageId,
  type OrchestrationV2LinkOrigin,
  type ProjectId,
  type ProviderInteractionMode,
  ProviderDriverKind,
  type ProviderOptionSelection,
  type RuntimeMode,
  ThreadId,
  linkOriginIsFenced,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { interactionModeRank, runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as BotAvatar from "./BotAvatar.ts";
import * as BotEvents from "./BotEvents.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as ServerConfig from "../config.ts";

const ASK_TIMEOUT = "120 seconds";
const SNAPSHOT_RUN_LIMIT = 20;
const TITLE_MAX_CHARS = 80;
const DEV_REPLAY_DRIVER = ProviderDriverKind.make("devReplay");

export interface BotCreateInput {
  readonly role: BotRole;
  readonly slug: BotSlug;
  readonly name: string;
  readonly description?: string | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly providerInstanceId: Bot["providerInstanceId"];
  readonly model: string;
  readonly options?: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
  readonly mcpServers?: ReadonlyArray<string> | undefined;
  readonly exclusiveMcpServers?: ReadonlyArray<string> | undefined;
  readonly avatar?: BotAvatarCreateInput | undefined;
}

export interface BotUpdateInput {
  readonly botId: BotId;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly enabled?: boolean | undefined;
  readonly providerInstanceId?: Bot["providerInstanceId"] | undefined;
  readonly model?: string | undefined;
  readonly options?: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
  readonly mcpServers?: ReadonlyArray<string> | undefined;
  readonly exclusiveMcpServers?: ReadonlyArray<string> | undefined;
  readonly avatar?: BotAvatarWriteInput | undefined;
}

export interface BotAskInput {
  readonly callerThreadId: ThreadId;
  readonly targetSlug: BotSlug;
  readonly task: string;
  readonly wait?: boolean | undefined;
}

export interface BotAskResult {
  readonly run: BotRun;
  readonly threadId: ThreadId;
}

export interface BotProjectLaunchInput {
  readonly callerThreadId: ThreadId;
  readonly task: string;
  readonly workspace?: "root" | "worktree" | undefined;
  readonly baseRef?: string | undefined;
  readonly branch?: string | undefined;
}

export interface BotProjectLaunchResult {
  readonly run: BotRun;
  readonly threadId: ThreadId;
}

export interface ResolvedBotCaller {
  readonly threadId: ThreadId;
  readonly bot: Bot | null;
  readonly binding: BotThreadBinding | null;
  readonly trust: BotCallerTrust;
}

const TERMINAL_RUN_STATUSES: ReadonlySet<BotRun["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

const notFound = (message: string) => new BotFailure({ code: "not_found", message });
const denied = (message: string) => new BotFailure({ code: "permission_denied", message });
const invalid = (message: string) => new BotFailure({ code: "invalid_request", message });

const callerKindOf = (caller: ResolvedBotCaller): BotRun["callerKind"] => {
  if (caller.bot === null) return "thread";
  if (caller.bot.role === "secretary") return "secretary";
  if (caller.bot.role === "project") return "project_bot";
  return "specialist_bot";
};

const permissionsOf = (bot: Bot, binding: BotThreadBinding): BotThreadPermissions => {
  const owner = binding.callerTrust === "owner_direct";
  const specialistDelegated = bot.role === "specialist" && binding.callerTrust === "delegated";
  return {
    canAsk: !specialistDelegated,
    canWriteCoreMemory: owner,
    canWriteSoul: owner,
    canAppendLearning: true,
    canLaunchProjectThread: bot.role === "project" && binding.bindingKind !== "project_task",
    canManageBots: bot.role === "secretary" && owner,
    canRequestDelete: bot.role === "secretary" && owner,
  };
};

export class BotService extends Context.Service<
  BotService,
  {
    readonly resolveCaller: (threadId: ThreadId) => Effect.Effect<ResolvedBotCaller>;
    readonly list: (input: {
      readonly role?: BotRole | undefined;
      readonly projectId?: ProjectId | undefined;
      readonly includeDisabled?: boolean | undefined;
    }) => Effect.Effect<ReadonlyArray<BotListEntry>, BotFailure>;
    readonly get: (input: BotGetInput) => Effect.Effect<BotGetResult, BotFailure>;
    readonly ensureSecretary: (input?: {
      readonly initialAvatar?: BotAvatarWriteInput | undefined;
    }) => Effect.Effect<Bot, BotFailure>;
    readonly create: (input: BotCreateInput) => Effect.Effect<Bot, BotFailure>;
    readonly update: (input: BotUpdateInput) => Effect.Effect<Bot, BotFailure>;
    readonly delete: (
      botId: BotId,
    ) => Effect.Effect<
      { readonly botId: BotId; readonly deleted: true; readonly directoryCleaned: boolean },
      BotFailure
    >;
    readonly memoryRead: (input: {
      readonly botId: BotId;
      readonly file?: BotMemoryFile | undefined;
      readonly trust?: BotCallerTrust | undefined;
    }) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly memoryWrite: (input: {
      readonly botId: BotId;
      readonly file: BotMemoryFile;
      readonly content: string;
      readonly baseRevision?: string | undefined;
      readonly trust?: BotCallerTrust | undefined;
    }) => Effect.Effect<BotMemoryDocument, BotFailure>;
    readonly openHomeThread: (
      botId: BotId,
    ) => Effect.Effect<{ readonly threadId: ThreadId; readonly created: boolean }, BotFailure>;
    readonly listRuns: (input: {
      readonly botId?: BotId | undefined;
      readonly threadId?: ThreadId | undefined;
      readonly status?: BotRun["status"] | undefined;
      readonly limit?: number | undefined;
      readonly before?: string | undefined;
    }) => Effect.Effect<BotStore.BotRunPage, BotFailure>;
    readonly listDeleteApprovals: (input: {
      readonly status?: BotDeleteApproval["status"] | undefined;
    }) => Effect.Effect<
      ReadonlyArray<{
        readonly approval: BotDeleteApproval;
        readonly targetBot: Bot;
        readonly impact: BotDeleteImpact;
      }>,
      BotFailure
    >;
    readonly resolveDeleteApproval: (input: {
      readonly approvalId: BotDeleteApproval["id"];
      readonly decision: "approve" | "reject";
    }) => Effect.Effect<
      {
        readonly approval: BotDeleteApproval;
        readonly deletedBotId: BotId | null;
        readonly directoryCleaned: boolean | null;
      },
      BotFailure
    >;
    readonly subscribe: () => Stream.Stream<BotStreamEvent, BotFailure>;
    readonly catalog: () => Effect.Effect<ReadonlyArray<Bot>, BotFailure>;
    readonly ask: (input: BotAskInput) => Effect.Effect<BotAskResult, BotFailure>;
    readonly runStatus: (input: {
      readonly callerThreadId: ThreadId;
      readonly runId: BotRun["id"];
    }) => Effect.Effect<BotRun, BotFailure>;
    readonly projectLaunchThread: (
      input: BotProjectLaunchInput,
    ) => Effect.Effect<BotProjectLaunchResult, BotFailure>;
    readonly memoryReadFor: (input: {
      readonly callerThreadId: ThreadId;
      readonly botSlug?: BotSlug | undefined;
      readonly file?: BotMemoryFile | undefined;
    }) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly memoryWriteCoreFor: (input: {
      readonly callerThreadId: ThreadId;
      readonly content: string;
      readonly botSlug?: BotSlug | undefined;
    }) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly soulUpdateFor: (input: {
      readonly callerThreadId: ThreadId;
      readonly content: string;
      readonly botSlug?: BotSlug | undefined;
    }) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly appendLearningFor: (input: {
      readonly callerThreadId: ThreadId;
      readonly content: string;
      readonly botSlug?: BotSlug | undefined;
    }) => Effect.Effect<ReadonlyArray<BotMemoryDocument>, BotFailure>;
    readonly createBySecretary: (input: {
      readonly callerThreadId: ThreadId;
      readonly spec: BotCreateInput;
    }) => Effect.Effect<Bot, BotFailure>;
    readonly updateBySecretary: (input: {
      readonly callerThreadId: ThreadId;
      readonly botSlug: BotSlug;
      readonly patch: Omit<BotUpdateInput, "botId" | "avatar">;
    }) => Effect.Effect<Bot, BotFailure>;
    readonly deleteRequestBySecretary: (input: {
      readonly callerThreadId: ThreadId;
      readonly targetSlug: BotSlug;
      readonly reason: string;
    }) => Effect.Effect<BotDeleteApproval, BotFailure>;
  }
>()("t3/bot/BotService") {}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const registry = yield* BotRegistry.BotRegistry;
  const memory = yield* BotMemory.BotMemory;
  const config = yield* ServerConfig.ServerConfig;
  const events = yield* BotEvents.BotEvents;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const providers = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  const folders = yield* Effect.serviceOption(ManagedProjectFolders.ManagedProjectFolders);

  const publish = (payload: BotEvents.BotEventPayload) =>
    events.publish(payload).pipe(Effect.asVoid);

  // 原子写只防撕裂，不防丢更新；删除与写入并发还会让目录复活。
  const botLocks = new Map<BotId, Semaphore.Semaphore>();
  const lockFor = (locks: Map<BotId, Semaphore.Semaphore>, botId: BotId) => {
    const existing = locks.get(botId);
    if (existing !== undefined) return existing;
    const created = Semaphore.makeUnsafe(1);
    locks.set(botId, created);
    return created;
  };
  const withLock = <A, E, R>(
    locks: Map<BotId, Semaphore.Semaphore>,
    botId: BotId,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> => lockFor(locks, botId).withPermits(1)(effect);

  const findCallerThread = Effect.fn("BotService.findCallerThread")(function* (threadId: ThreadId) {
    return yield* projections
      .findThread(threadId)
      .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
  });

  const callerModeLimits = (
    thread: { runtimeMode: RuntimeMode; interactionMode: ProviderInteractionMode } | null,
  ) => ({
    runtimeMode: thread?.runtimeMode ?? ("full-access" as RuntimeMode),
    interactionMode: thread?.interactionMode ?? ("default" as ProviderInteractionMode),
  });

  /** `home` 绑定的信任态取决于推着当前轮次的人：只有人类用户直发才是 `owner_direct`。 */
  const homeCallerIsUserDriven = Effect.fn("BotService.homeCallerIsUserDriven")(function* (
    threadId: ThreadId,
  ) {
    const snapshot = yield* projections
      .getThreadSnapshot(threadId)
      .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
    if (snapshot === null) return false;
    const runs = [...snapshot.projection.runs].sort((left, right) => left.ordinal - right.ordinal);
    const latest = runs.at(-1);
    if (latest === undefined) return true;
    const trigger = snapshot.projection.messages.find(
      (message) => message.id === latest.userMessageId,
    );
    if (trigger === undefined) return true;
    return (
      trigger.createdBy === "user" &&
      trigger.senderThreadId === undefined &&
      trigger.scheduledTaskId === undefined &&
      trigger.linkedSender === undefined
    );
  });

  const callerTrustOf = Effect.fn("BotService.callerTrustOf")(function* (
    binding: BotThreadBinding,
  ) {
    if (binding.bindingKind !== "home" || binding.callerTrust !== "owner_direct") {
      return binding.callerTrust;
    }
    return (yield* homeCallerIsUserDriven(binding.threadId))
      ? ("owner_direct" as const)
      : ("delegated" as const);
  });

  const assertWithinCallerModes = (
    limits: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
    requested: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
  ) =>
    runtimeModeRank(requested.runtimeMode) > runtimeModeRank(limits.runtimeMode) ||
    interactionModeRank(requested.interactionMode) > interactionModeRank(limits.interactionMode)
      ? Effect.fail(
          denied(
            `目标启动模式 ${requested.runtimeMode}/${requested.interactionMode} 宽于调用方上限 ${limits.runtimeMode}/${limits.interactionMode}。`,
          ),
        )
      : Effect.void;

  const assertFencedLinkNotManaging = (
    thread: { readonly linkOrigin?: OrchestrationV2LinkOrigin | undefined } | null,
  ) => {
    const origin = thread?.linkOrigin;
    return origin !== undefined && linkOriginIsFenced(origin)
      ? Effect.fail(denied("受限的跨环境链接会话不能管理 Bot。"))
      : Effect.void;
  };

  const validateBotConfiguration = (input: {
    readonly role: BotRole;
    readonly mcpServers: ReadonlyArray<string>;
    readonly exclusiveMcpServers: ReadonlyArray<string>;
  }) => {
    if (input.role !== "specialist" && input.exclusiveMcpServers.length > 0) {
      return invalid("只有专业 Bot 可以配置独占 MCP。");
    }
    const mounted = new Set(input.mcpServers);
    const orphan = input.exclusiveMcpServers.find((name) => !mounted.has(name));
    return orphan === undefined
      ? Effect.void
      : invalid(`独占 MCP「${orphan}」必须同时出现在 mcpServers 中。`);
  };

  const resolveCaller: BotService["Service"]["resolveCaller"] = Effect.fn(
    "BotService.resolveCaller",
  )(function* (threadId) {
    const binding = registry.bindingByThread(threadId);
    if (binding === null) {
      return {
        threadId,
        bot: null,
        binding: null,
        trust: "owner_direct",
      } satisfies ResolvedBotCaller;
    }
    const bot = registry.botById(binding.botId) ?? (yield* store.getBot(binding.botId));
    return {
      threadId,
      bot,
      binding,
      trust: yield* callerTrustOf(binding),
    } satisfies ResolvedBotCaller;
  });

  const allocateThread = Effect.fn("BotService.allocateThread")(function* (projectId: ProjectId) {
    return yield* ids.allocate.thread({ projectId }).pipe(
      Effect.mapError(
        (cause) =>
          new BotFailure({
            code: "launch_failed",
            message: "分配线程标识失败。",
            cause,
          }),
      ),
    );
  });

  const requireBot = Effect.fn("BotService.requireBot")(function* (botId: BotId) {
    const bot = registry.botById(botId) ?? (yield* store.getBot(botId));
    if (bot === null) return yield* notFound("Bot 不存在。");
    return bot;
  });

  const requireStoredBot = Effect.fn("BotService.requireStoredBot")(function* (botId: BotId) {
    const bot = yield* store.getBot(botId);
    if (bot === null) return yield* notFound("Bot 不存在。");
    return bot;
  });

  const requireBotBySlug = Effect.fn("BotService.requireBotBySlug")(function* (slug: BotSlug) {
    const bot = registry.botBySlug(slug) ?? (yield* store.getBotBySlug(slug));
    if (bot === null) return yield* notFound("Bot 不存在。");
    return bot;
  });

  const impactOf = Effect.fn("BotService.impactOf")(function* (bot: Bot) {
    const stats = yield* memory.stats(bot.id);
    return {
      botId: bot.id,
      threadCount: yield* store.countBindings(bot.id),
      runCount: yield* store.countRuns(bot.id),
      memoryBytes: stats.bytes,
      memoryFiles: stats.files,
      homeThreadId: bot.homeThreadId,
    } satisfies BotDeleteImpact;
  });

  const entryOf = Effect.fn("BotService.entryOf")(function* (bot: Bot) {
    return {
      bot,
      activeRunCount: yield* store.activeRunCount(bot.id),
      pendingApprovalCount: yield* store.pendingApprovalCount(bot.id),
    } satisfies BotListEntry;
  });

  const list: BotService["Service"]["list"] = Effect.fn("BotService.list")(function* (input) {
    const bots = yield* store.listBots({
      role: input.role,
      projectId: input.projectId,
      includeDisabled: input.includeDisabled === true,
    });
    return yield* Effect.forEach(bots, entryOf);
  });

  const memoryDocuments = Effect.fn("BotService.memoryDocuments")(function* (
    botId: BotId,
    file: BotMemoryFile | undefined,
    trust: BotCallerTrust,
  ) {
    const files: ReadonlyArray<BotMemoryFile> =
      file === undefined ? ["soul", "core_memory", "learnings"] : [file];
    return yield* Effect.forEach(files, (name) =>
      memory.read(botId, name, trust).pipe(
        Effect.map(
          (document): BotMemoryDocument =>
            document ?? {
              botId,
              file: name,
              content: "",
              bytes: 0,
              updatedAt: null,
              writable: name === "learnings" || trust === "owner_direct",
              revision: BotMemory.revisionOf(""),
            },
        ),
      ),
    );
  });

  const get: BotService["Service"]["get"] = Effect.fn("BotService.get")(function* (
    input: BotGetInput,
  ) {
    if (input.kind === "thread") {
      const binding = registry.bindingByThread(input.threadId);
      if (binding === null) {
        return {
          kind: "thread",
          threadId: input.threadId,
          binding: null,
          bot: null,
          permissions: null,
        } satisfies BotThreadLookup;
      }
      const bot = registry.botById(binding.botId) ?? (yield* store.getBot(binding.botId));
      const trust = yield* callerTrustOf(binding);
      return {
        kind: "thread",
        threadId: input.threadId,
        binding,
        bot,
        permissions: bot === null ? null : permissionsOf(bot, { ...binding, callerTrust: trust }),
      } satisfies BotThreadLookup;
    }
    const bot = yield* requireBot(input.botId);
    const bindings = registry.bindings().filter((binding) => binding.botId === bot.id);
    const revisions: {
      soul: string | null;
      core_memory: string | null;
      learnings: string | null;
    } = { soul: null, core_memory: null, learnings: null };
    for (const file of ["soul", "core_memory", "learnings"] as const) {
      const document = yield* memory.read(bot.id, file, "owner_direct");
      revisions[file] = document === null ? null : document.revision;
    }
    return {
      kind: "bot",
      bot,
      bindings,
      activeRunCount: yield* store.activeRunCount(bot.id),
      pendingApprovalCount: yield* store.pendingApprovalCount(bot.id),
      memoryRevisions: revisions,
      deleteImpact: yield* impactOf(bot),
    } satisfies BotDetail;
  });

  const buildBot = (
    id: BotId,
    input: BotCreateInput,
    createdBy: Bot["createdBy"],
    now: DateTime.Utc,
    customAvatar?: BotAvatar.ParsedBotAvatar,
  ): Bot => ({
    id,
    slug: input.slug,
    name: input.name.trim(),
    role: input.role,
    description: input.description ?? "",
    enabled: true,
    boundProjectId: input.role === "project" ? (input.projectId ?? null) : null,
    providerInstanceId: input.providerInstanceId,
    model: input.model,
    options: [...(input.options ?? [])],
    runtimeMode: input.runtimeMode ?? "approval-required",
    interactionMode: input.interactionMode ?? "default",
    mcpServers: [...(input.mcpServers ?? [])],
    exclusiveMcpServers: [...(input.exclusiveMcpServers ?? [])],
    homeThreadId: null,
    avatar:
      customAvatar !== undefined
        ? {
            kind: "custom" as const,
            revision: customAvatar.revision,
            mimeType: customAvatar.mimeType,
          }
        : input.avatar?.kind === "preset"
          ? { kind: "preset", mascot: input.avatar.mascot, accent: input.avatar.accent }
          : { kind: "default" },
    createdBy,
    createdAt: now,
    updatedAt: now,
  });

  const createBot = Effect.fn("BotService.createBot")(function* (
    input: BotCreateInput,
    createdBy: Bot["createdBy"],
    customAvatar?: BotAvatar.ParsedBotAvatar,
  ) {
    if (input.name.trim().length === 0) return yield* invalid("Bot 名称不能为空。");
    if (input.role === "project" && input.projectId === undefined) {
      return yield* invalid("项目 Bot 必须指定所属项目。");
    }
    yield* validateBotConfiguration({
      role: input.role,
      mcpServers: input.mcpServers ?? [],
      exclusiveMcpServers: input.exclusiveMcpServers ?? [],
    });
    if (input.role === "secretary") {
      const existing = yield* store.listBots({ role: "secretary", includeDisabled: true });
      if (existing.length > 0) {
        return yield* new BotFailure({
          code: "secretary_exists",
          message: "秘书 Bot 只能有一个。",
        });
      }
    }
    if (input.role === "project" && input.projectId !== undefined) {
      const existing = yield* store.listBots({ projectId: input.projectId, includeDisabled: true });
      if (existing.some((bot) => bot.role === "project")) {
        return yield* new BotFailure({
          code: "project_bot_exists",
          message: "该项目已有项目 Bot。",
        });
      }
    }
    if ((yield* store.getBotBySlug(input.slug)) !== null) {
      return yield* new BotFailure({ code: "slug_taken", message: "该 slug 已被占用。" });
    }
    const now = yield* DateTime.now;
    const botId = BotId.make(yield* randomUuidV4);
    let wroteNewAvatarFile = false;
    if (customAvatar !== undefined) {
      const written = yield* BotAvatar.writeBotAvatarFile({
        stateDir: config.stateDir,
        botId,
        revision: customAvatar.revision,
        mimeType: customAvatar.mimeType,
        bytes: customAvatar.bytes,
      });
      wroteNewAvatarFile = written.wroteNewFile;
    }
    const bot = buildBot(botId, input, createdBy, now, customAvatar);
    yield* store.insertBot(bot).pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit) && wroteNewAvatarFile && customAvatar !== undefined
          ? BotAvatar.removeBotAvatarFile({
              stateDir: config.stateDir,
              botId,
              revision: customAvatar.revision,
              mimeType: customAvatar.mimeType,
            })
          : Effect.void,
      ),
    );
    registry.trackBot(bot);
    yield* publish({ type: "bot.updated", bot });
    return bot;
  });

  const create: BotService["Service"]["create"] = (input) => createBot(input, "user");

  const update: BotService["Service"]["update"] = Effect.fn("BotService.update")(function* (input) {
    if (input.name !== undefined && input.name.trim().length === 0) {
      return yield* invalid("Bot 名称不能为空。");
    }
    return yield* withLock(
      botLocks,
      input.botId,
      Effect.gen(function* () {
        const current = yield* requireStoredBot(input.botId);
        yield* validateBotConfiguration({
          role: current.role,
          mcpServers: input.mcpServers ?? current.mcpServers,
          exclusiveMcpServers: input.exclusiveMcpServers ?? current.exclusiveMcpServers,
        });
        let avatar = current.avatar;
        let uploadedAvatar: BotAvatar.ParsedBotAvatar | null = null;
        if (input.avatar !== undefined) {
          switch (input.avatar.kind) {
            case "default":
              avatar = { kind: "default" };
              break;
            case "preset":
              avatar = {
                kind: "preset",
                mascot: input.avatar.mascot,
                accent: input.avatar.accent,
              };
              break;
            case "custom": {
              const parsed = BotAvatar.parseBotAvatarDataUrl(input.avatar.dataUrl);
              if (!parsed.ok) return yield* invalid(parsed.message);
              uploadedAvatar = parsed.avatar;
              avatar = {
                kind: "custom",
                revision: parsed.avatar.revision,
                mimeType: parsed.avatar.mimeType,
              };
              break;
            }
          }
        }
        let wroteNewAvatarFile = false;
        if (uploadedAvatar !== null) {
          const written = yield* BotAvatar.writeBotAvatarFile({
            stateDir: config.stateDir,
            botId: current.id,
            revision: uploadedAvatar.revision,
            mimeType: uploadedAvatar.mimeType,
            bytes: uploadedAvatar.bytes,
          });
          wroteNewAvatarFile = written.wroteNewFile;
        }
        const bot: Bot = {
          ...current,
          ...(input.name === undefined ? {} : { name: input.name.trim() }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
          ...(input.providerInstanceId === undefined
            ? {}
            : { providerInstanceId: input.providerInstanceId }),
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.options === undefined ? {} : { options: [...input.options] }),
          ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
          ...(input.interactionMode === undefined
            ? {}
            : { interactionMode: input.interactionMode }),
          ...(input.mcpServers === undefined ? {} : { mcpServers: [...input.mcpServers] }),
          ...(input.exclusiveMcpServers === undefined
            ? {}
            : { exclusiveMcpServers: [...input.exclusiveMcpServers] }),
          ...(input.avatar === undefined ? {} : { avatar }),
          updatedAt: yield* DateTime.now,
        };
        yield* store.updateBot(bot).pipe(
          Effect.onExit((exit) =>
            Exit.isFailure(exit) && wroteNewAvatarFile && uploadedAvatar !== null
              ? BotAvatar.removeBotAvatarFile({
                  stateDir: config.stateDir,
                  botId: current.id,
                  revision: uploadedAvatar.revision,
                  mimeType: uploadedAvatar.mimeType,
                })
              : Effect.void,
          ),
        );
        registry.updateBot(bot);
        yield* publish({ type: "bot.updated", bot });
        if (
          input.avatar !== undefined &&
          current.avatar.kind === "custom" &&
          (avatar.kind !== "custom" ||
            avatar.revision !== current.avatar.revision ||
            avatar.mimeType !== current.avatar.mimeType)
        ) {
          yield* BotAvatar.removeBotAvatarFile({
            stateDir: config.stateDir,
            botId: current.id,
            revision: current.avatar.revision,
            mimeType: current.avatar.mimeType,
          });
        }
        return bot;
      }),
    );
  });

  const fallbackProviderSelection = Effect.fn("BotService.fallbackProviderSelection")(function* () {
    if (Option.isNone(providers)) return null;
    const available = yield* providers.value.getProviders;
    const ready = available.filter(
      (provider) => provider.enabled && provider.status === "ready" && provider.models.length > 0,
    );
    const preferred = ready.find((provider) => provider.driver !== DEV_REPLAY_DRIVER) ?? ready[0];
    if (preferred === undefined) return null;
    const chosen = preferred.models.find((entry) => entry.isDefault) ?? preferred.models[0];
    if (chosen === undefined) return null;
    return {
      instanceId: preferred.instanceId,
      model: chosen.slug,
      options: [] as ReadonlyArray<ProviderOptionSelection>,
    };
  });

  const ensureSecretary: BotService["Service"]["ensureSecretary"] = Effect.fn(
    "BotService.ensureSecretary",
  )(function* (input = {}) {
    const existing = yield* store.listBots({ role: "secretary", includeDisabled: true });
    const secretary = existing[0];
    if (secretary !== undefined) return secretary;
    if (Option.isNone(settings)) {
      return yield* new BotFailure({
        code: "not_available",
        message: "无法读取设置，暂时不能创建秘书 Bot。",
      });
    }
    const value = yield* settings.value.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new BotFailure({
            code: "not_available",
            message: "无法读取设置，暂时不能创建秘书 Bot。",
            cause,
          }),
      ),
    );
    const selection =
      value.defaultModelSelection ??
      value.fallbackModelSelection ??
      (yield* fallbackProviderSelection());
    if (selection === null) {
      return yield* new BotFailure({
        code: "not_available",
        message: "请先在设置中选择默认模型，再创建秘书 Bot。",
      });
    }
    let customAvatar: BotAvatar.ParsedBotAvatar | undefined;
    let createAvatar: BotAvatarCreateInput | undefined;
    if (input.initialAvatar?.kind === "custom") {
      const parsed = BotAvatar.parseBotAvatarDataUrl(input.initialAvatar.dataUrl);
      if (!parsed.ok) return yield* invalid(parsed.message);
      customAvatar = parsed.avatar;
    } else if (input.initialAvatar !== undefined) {
      createAvatar = input.initialAvatar;
    }
    const created = yield* createBot(
      {
        role: "secretary",
        slug: BotSlug.make("secretary"),
        name: "秘书",
        description: "总控秘书：理解全局意图、创建与管理 Bot、派活与转告。",
        providerInstanceId: selection.instanceId,
        model: selection.model,
        options: selection.options ?? [],
        runtimeMode: value.defaultRuntimeMode,
        interactionMode: "default",
        ...(createAvatar === undefined ? {} : { avatar: createAvatar }),
      },
      "user",
      customAvatar,
    ).pipe(
      Effect.match({
        onFailure: (failure) => ({ kind: "failed" as const, failure }),
        onSuccess: (bot) => ({ kind: "created" as const, bot }),
      }),
    );
    if (created.kind === "created") return created.bot;
    // 并发初始化时唯一约束败者已由 createBot 清理本次新建头像文件，这里复用胜者。
    const uniqueConflict =
      created.failure.code === "secretary_exists" ||
      created.failure.code === "slug_taken" ||
      (created.failure.code === "invalid_request" &&
        /UNIQUE constraint failed|UniqueViolation/i.test(String(created.failure.cause ?? "")));
    if (!uniqueConflict) return yield* created.failure;
    const winner = (yield* store.listBots({ role: "secretary", includeDisabled: true }))[0];
    if (winner !== undefined) return winner;
    return yield* created.failure;
  });

  const purgeBot = Effect.fn("BotService.purgeBot")(function* (bot: Bot) {
    const bindings = registry.bindings().filter((binding) => binding.botId === bot.id);
    yield* store.deleteBotCascade(bot.id);
    registry.untrackBot(bot.id);
    const directoryCleaned = yield* memory.removeDirectory(bot.id);
    yield* publish({ type: "bot.deleted", botId: bot.id });
    for (const binding of bindings) {
      yield* publish({ type: "binding.updated", threadId: binding.threadId, binding: null });
    }
    return directoryCleaned;
  });

  const deleteBot: BotService["Service"]["delete"] = Effect.fn("BotService.delete")(
    function* (botId) {
      return yield* withLock(
        botLocks,
        botId,
        Effect.gen(function* () {
          const bot = yield* requireBot(botId);
          const directoryCleaned = yield* purgeBot(bot);
          return { botId, deleted: true as const, directoryCleaned };
        }),
      );
    },
  );

  const memoryRead: BotService["Service"]["memoryRead"] = Effect.fn("BotService.memoryRead")(
    function* (input) {
      const bot = yield* requireBot(input.botId);
      return yield* memoryDocuments(bot.id, input.file, input.trust ?? "owner_direct");
    },
  );

  const memoryWrite: BotService["Service"]["memoryWrite"] = Effect.fn("BotService.memoryWrite")(
    function* (input) {
      return yield* withLock(
        botLocks,
        input.botId,
        Effect.gen(function* () {
          const bot = yield* requireBot(input.botId);
          const document = yield* memory.write({
            botId: bot.id,
            file: input.file,
            content: input.content,
            baseRevision: input.baseRevision,
            trust: input.trust ?? "owner_direct",
          });
          yield* publish({
            type: "memory.updated",
            botId: bot.id,
            file: input.file,
            memoryRevision: document.revision,
          });
          return document;
        }),
      );
    },
  );

  const homeProjectFor = Effect.fn("BotService.homeProjectFor")(function* (bot: Bot) {
    if (bot.role === "project" && bot.boundProjectId !== null) return bot.boundProjectId;
    if (Option.isSome(folders)) {
      const scratch = yield* folders.value.ensureScratchProject.pipe(
        Effect.match({ onFailure: () => null, onSuccess: (value) => value.projectId }),
      );
      if (scratch !== null) return scratch;
    }
    if (Option.isSome(projects)) {
      const shells = yield* projects.value
        .listShells()
        .pipe(Effect.match({ onFailure: () => null, onSuccess: (value) => value }));
      const first = shells?.[0];
      if (first !== undefined) return first.id;
    }
    return yield* new BotFailure({
      code: "not_available",
      message: "没有可用的项目工作区，无法为 Bot 创建常驻会话。",
    });
  });

  const launchFailed = (bot: Bot, cause: unknown) =>
    new BotFailure({
      code: "launch_failed",
      message: `启动 Bot「${bot.name}」的线程失败。`,
      cause,
    });

  const openHomeThread: BotService["Service"]["openHomeThread"] = Effect.fn(
    "BotService.openHomeThread",
  )(function* (botId) {
    // 并发点击会各开一条 Home 线程；按 Bot 互斥后第二个人直接复用第一条。
    return yield* withLock(
      botLocks,
      botId,
      Effect.gen(function* () {
        let bot = yield* requireStoredBot(botId);
        const existing = registry
          .bindings()
          .find((binding) => binding.botId === bot.id && binding.bindingKind === "home");
        if (existing !== undefined) {
          const read = yield* projections.findThread(existing.threadId).pipe(
            Effect.match({
              onFailure: (cause) => ({ kind: "failed" as const, cause }),
              onSuccess: (thread) => ({ kind: "ok" as const, thread }),
            }),
          );
          // 读取失败与线程确实不存在必须区分：前者不能当成“已删除”把绑定清掉。
          if (read.kind === "failed") {
            return yield* new BotFailure({
              code: "not_available",
              message: "读取 Bot 常驻会话状态失败。",
              cause: read.cause,
            });
          }
          if (read.thread !== null) return { threadId: existing.threadId, created: false };
          yield* store.deleteBinding(existing.threadId);
          registry.untrackBinding(existing.threadId);
          yield* publish({
            type: "binding.updated",
            threadId: existing.threadId,
            binding: null,
          });
          if (bot.homeThreadId === existing.threadId) {
            const clearedAt = yield* DateTime.now;
            yield* store.updateBotHomeThread({
              botId: bot.id,
              homeThreadId: null,
              updatedAt: clearedAt,
            });
            const cleared: Bot = { ...bot, homeThreadId: null, updatedAt: clearedAt };
            registry.updateBot(cleared);
            yield* publish({ type: "bot.updated", bot: cleared });
            bot = cleared;
          }
        }
        const projectId = yield* homeProjectFor(bot);
        const threadId = yield* allocateThread(projectId);
        const now = yield* DateTime.now;
        const binding: BotThreadBinding = {
          threadId,
          botId: bot.id,
          bindingKind: "home",
          callerTrust: "owner_direct",
          callerThreadId: null,
          callerBotId: null,
          runId: null,
          createdAt: now,
        };
        yield* store.upsertBinding(binding);
        registry.trackBinding(binding);
        yield* publish({ type: "binding.updated", threadId, binding });
        yield* store.updateBotHomeThread({
          botId: bot.id,
          homeThreadId: threadId,
          updatedAt: now,
        });
        const withHome: Bot = { ...bot, homeThreadId: threadId, updatedAt: now };
        registry.updateBot(withHome);
        yield* publish({ type: "bot.updated", bot: withHome });

        const rollback = Effect.gen(function* () {
          yield* store.deleteBinding(threadId).pipe(Effect.orDie);
          registry.untrackBinding(threadId);
          yield* publish({ type: "binding.updated", threadId, binding: null });
          const clearedAt = yield* DateTime.now;
          yield* store.updateBotHomeThread({
            botId: bot.id,
            homeThreadId: null,
            updatedAt: clearedAt,
          });
          const cleared: Bot = { ...bot, homeThreadId: null, updatedAt: clearedAt };
          registry.updateBot(cleared);
          yield* publish({ type: "bot.updated", bot: cleared });
        });

        yield* launches
          .launch({
            commandId: CommandId.make(yield* randomUuidV4),
            threadId,
            projectId,
            title: `${bot.name} · Home`,
            generateTitle: false,
            titleRenamed: true,
            modelSelection: {
              instanceId: bot.providerInstanceId,
              model: bot.model,
              options: bot.options,
            } satisfies ModelSelection,
            runtimeMode: bot.runtimeMode,
            interactionMode: bot.interactionMode,
            workspaceStrategy: { type: "root" },
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(
            Effect.mapError((cause) => launchFailed(bot, cause)),
            Effect.onError(() => rollback),
          );
        return { threadId, created: true };
      }),
    );
  });

  const reserveRun = Effect.fn("BotService.reserveRun")(function* (input: {
    readonly bot: Bot;
    readonly threadId: ThreadId;
    readonly bindingKind: BotThreadBinding["bindingKind"];
    readonly caller: ResolvedBotCaller;
    readonly task: string;
  }) {
    const now = yield* DateTime.now;
    const run: BotRun = {
      id: yield* BotStore.newRunId(),
      botId: input.bot.id,
      threadId: input.threadId,
      callerKind: callerKindOf(input.caller),
      callerThreadId: input.caller.threadId,
      callerBotId: input.caller.bot?.id ?? null,
      task: input.task,
      status: "queued",
      resultPreview: null,
      error: null,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
    };
    const binding: BotThreadBinding = {
      threadId: input.threadId,
      botId: input.bot.id,
      bindingKind: input.bindingKind,
      callerTrust: "delegated",
      callerThreadId: input.caller.threadId,
      callerBotId: input.caller.bot?.id ?? null,
      runId: run.id,
      createdAt: now,
    };
    yield* store.reserveRunAndBinding(run, binding);
    registry.trackBinding(binding);
    yield* publish({ type: "binding.updated", threadId: input.threadId, binding });
    return { run, binding };
  });

  const rollbackRun = Effect.fn("BotService.rollbackRun")(function* (input: {
    readonly run: BotRun;
    readonly threadId: ThreadId;
    readonly message: string;
    readonly cause?: unknown;
  }) {
    yield* store.deleteBinding(input.threadId).pipe(Effect.orDie);
    registry.untrackBinding(input.threadId);
    yield* publish({ type: "binding.updated", threadId: input.threadId, binding: null });
    yield* store.updateRun({
      runId: input.run.id,
      status: "failed",
      error: input.message,
      finishedAt: yield* DateTime.now,
    });
    const failed = yield* store.getRun(input.run.id);
    if (failed !== null) yield* publish({ type: "run.updated", run: failed });
  });

  const callerChain = (threadId: ThreadId): ReadonlyArray<BotId> => {
    const chain: Array<BotId> = [];
    let current = registry.bindingByThread(threadId);
    while (current !== null) {
      chain.push(current.botId);
      current =
        current.callerThreadId === null ? null : registry.bindingByThread(current.callerThreadId);
    }
    return chain;
  };

  const ask = Effect.fn("BotService.ask")(function* (input: BotAskInput) {
    const task = input.task.trim();
    if (task.length === 0) return yield* invalid("缺少 task。");
    const caller = yield* resolveCaller(input.callerThreadId);
    const target = yield* requireBotBySlug(input.targetSlug);
    if (!target.enabled) {
      return yield* new BotFailure({ code: "bot_disabled", message: "目标 Bot 已停用。" });
    }
    const callerIsSecretaryOwner =
      caller.bot?.role === "secretary" && caller.trust === "owner_direct";
    const callerIsSpecialistDelegated =
      caller.bot?.role === "specialist" && caller.trust === "delegated";
    if (callerIsSpecialistDelegated) {
      return yield* denied("专业 Bot 的委托运行不能再调用 ask。");
    }
    const allowed =
      target.role === "specialist" || (callerIsSecretaryOwner && target.role === "project");
    if (!allowed) {
      return yield* denied("ask 只能委托已启用的专业 Bot（秘书可委托项目 Bot）。");
    }
    const chain = callerChain(input.callerThreadId);
    if (chain.length >= 3) {
      return yield* new BotFailure({ code: "recursion_denied", message: "委托链过深。" });
    }
    if (chain.includes(target.id)) {
      return yield* new BotFailure({ code: "recursion_denied", message: "检测到循环委托。" });
    }
    const callerThread = yield* findCallerThread(input.callerThreadId);
    yield* assertWithinCallerModes(callerModeLimits(callerThread), {
      runtimeMode: target.runtimeMode,
      interactionMode: target.interactionMode,
    });
    const projectId = yield* homeProjectFor(target);
    const threadId = yield* allocateThread(projectId);
    const { run } = yield* reserveRun({
      bot: target,
      threadId,
      bindingKind: "delegated_run",
      caller,
      task,
    });
    const title = `[委派] ${task.split("\n")[0]?.slice(0, TITLE_MAX_CHARS) ?? target.name}`;
    const launched = yield* launches
      .launch({
        commandId: CommandId.make(yield* randomUuidV4),
        threadId,
        projectId,
        title,
        generateTitle: false,
        titleRenamed: true,
        modelSelection: {
          instanceId: target.providerInstanceId,
          model: target.model,
          options: target.options,
        } satisfies ModelSelection,
        runtimeMode: target.runtimeMode,
        interactionMode: target.interactionMode,
        workspaceStrategy: { type: "root" },
        initialMessage: { text: task, attachments: [] },
        createdBy: "agent",
        creationSource: "mcp",
        ...(callerThread?.linkOrigin === undefined ? {} : { linkOrigin: callerThread.linkOrigin }),
      })
      .pipe(
        Effect.match({
          onFailure: (cause) => cause,
          onSuccess: () => null,
        }),
      );
    if (launched !== null) {
      yield* rollbackRun({
        run,
        threadId,
        message: `启动 ${target.name} 的委托线程失败。`,
        cause: launched,
      });
      return yield* launchFailed(target, launched);
    }
    const settled = input.wait === false ? yield* store.getRun(run.id) : yield* waitForRun(run.id);
    return { run: settled ?? run, threadId };
  });

  const waitForRun = Effect.fn("BotService.waitForRun")(function* (runId: BotRun["id"]) {
    const finished = yield* Effect.scoped(
      Effect.gen(function* () {
        const done = yield* Deferred.make<BotRun>();
        yield* events.observe((event) => {
          if (
            event.type === "run.updated" &&
            event.run.id === runId &&
            TERMINAL_RUN_STATUSES.has(event.run.status)
          ) {
            return Deferred.succeed(done, event.run).pipe(Effect.asVoid);
          }
          return Effect.void;
        });
        const existing = yield* store.getRun(runId);
        if (existing !== null && TERMINAL_RUN_STATUSES.has(existing.status)) {
          return { run: existing as BotRun | null };
        }
        const waited = yield* Deferred.await(done).pipe(Effect.timeoutOption(ASK_TIMEOUT));
        return { run: Option.isSome(waited) ? waited.value : null };
      }),
    );
    if (finished.run !== null) return finished.run;
    return yield* store.getRun(runId);
  });

  const runStatus: BotService["Service"]["runStatus"] = Effect.fn("BotService.runStatus")(
    function* (input) {
      const run = yield* store.getRun(input.runId);
      if (run === null) return yield* notFound("运行记录不存在。");
      const caller = yield* resolveCaller(input.callerThreadId);
      const visible =
        caller.bot?.role === "secretary" ||
        run.callerThreadId === input.callerThreadId ||
        run.threadId === input.callerThreadId;
      if (!visible) return yield* denied("只能查询自己发起的运行。");
      return run;
    },
  );

  const projectLaunchThread: BotService["Service"]["projectLaunchThread"] = Effect.fn(
    "BotService.projectLaunchThread",
  )(function* (input) {
    const task = input.task.trim();
    if (task.length === 0) return yield* invalid("缺少 task。");
    const caller = yield* resolveCaller(input.callerThreadId);
    const bot = caller.bot;
    if (bot === null || bot.role !== "project") {
      return yield* denied("只有项目 Bot 可以开项目线程。");
    }
    if (
      caller.binding === null ||
      (caller.binding.bindingKind !== "home" && caller.binding.bindingKind !== "delegated_run")
    ) {
      return yield* denied("项目任务线程不能再开项目线程。");
    }
    const chain = callerChain(input.callerThreadId);
    if (chain.length >= 3) {
      return yield* new BotFailure({ code: "recursion_denied", message: "委托链过深。" });
    }
    if (bot.boundProjectId === null) {
      return yield* new BotFailure({ code: "not_available", message: "项目 Bot 未绑定项目。" });
    }
    const callerThread = yield* findCallerThread(input.callerThreadId);
    yield* assertWithinCallerModes(callerModeLimits(callerThread), {
      runtimeMode: bot.runtimeMode,
      interactionMode: bot.interactionMode,
    });
    const projectId = bot.boundProjectId;
    let strategy: ThreadLaunch.ThreadLaunchWorkspaceStrategy = {
      type: "root",
      ...(input.branch === undefined ? {} : { branch: input.branch }),
    };
    let note = "";
    if (input.workspace === "worktree") {
      const baseRef = input.baseRef ?? "HEAD";
      const worktree: ThreadLaunch.ThreadLaunchWorkspaceStrategy = {
        type: "worktree",
        baseRef,
        startFromOrigin: false,
        ...(input.branch === undefined ? {} : { branch: input.branch }),
      };
      const check = yield* launches
        .checkWorktreeBase({ projectId, workspaceStrategy: worktree })
        .pipe(
          Effect.match({
            onFailure: (error) => error,
            onSuccess: () => null,
          }),
        );
      if (check === null) {
        strategy = worktree;
      } else if (check._tag === "ThreadLaunchNotRepositoryError") {
        note = "（工作区降级：父目录不是 Git 仓库，已使用共享工作区。）\n";
        yield* Effect.logInfo("bot: worktree 不可用，降级为 root", { projectId });
      } else {
        return yield* invalid(`worktree 基线不可用：${check.message}`);
      }
    }
    const threadId = yield* allocateThread(projectId);
    const { run } = yield* reserveRun({
      bot,
      threadId,
      bindingKind: "project_task",
      caller,
      task,
    });
    const title = `[项目任务] ${task.split("\n")[0]?.slice(0, TITLE_MAX_CHARS) ?? bot.name}`;
    const launched = yield* launches
      .launch({
        commandId: CommandId.make(yield* randomUuidV4),
        threadId,
        projectId,
        title,
        generateTitle: false,
        titleRenamed: true,
        modelSelection: {
          instanceId: bot.providerInstanceId,
          model: bot.model,
          options: bot.options,
        } satisfies ModelSelection,
        runtimeMode: bot.runtimeMode,
        interactionMode: bot.interactionMode,
        workspaceStrategy: strategy,
        initialMessage: { text: `${note}${task}`, attachments: [] },
        createdBy: "agent",
        creationSource: "mcp",
        ...(callerThread?.linkOrigin === undefined ? {} : { linkOrigin: callerThread.linkOrigin }),
      })
      .pipe(
        Effect.match({
          onFailure: (cause) => cause,
          onSuccess: () => null,
        }),
      );
    if (launched !== null) {
      yield* rollbackRun({
        run,
        threadId,
        message: "启动项目任务线程失败。",
        cause: launched,
      });
      return yield* launchFailed(bot, launched);
    }
    return { run, threadId };
  });

  const requireOwnerDirectBot = Effect.fn("BotService.requireOwnerDirectBot")(function* (
    callerThreadId: ThreadId,
  ) {
    const caller = yield* resolveCaller(callerThreadId);
    if (caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    if (caller.trust !== "owner_direct") {
      return yield* denied("委托运行期间核心记忆与人格只读。");
    }
    return caller;
  });

  const memoryTarget = Effect.fn("BotService.memoryTarget")(function* (input: {
    readonly caller: ResolvedBotCaller;
    readonly botSlug?: BotSlug | undefined;
  }) {
    if (input.caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    if (input.botSlug === undefined) return input.caller.bot;
    const target = yield* requireBotBySlug(input.botSlug);
    if (target.id !== input.caller.bot.id) {
      return yield* denied("只能读写自己的记忆文件。");
    }
    return target;
  });

  const memoryReadFor: BotService["Service"]["memoryReadFor"] = Effect.fn(
    "BotService.memoryReadFor",
  )(function* (input) {
    const caller = yield* resolveCaller(input.callerThreadId);
    if (caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    const target = yield* memoryTarget({ caller, botSlug: input.botSlug });
    return yield* memoryDocuments(target.id, input.file, caller.trust);
  });

  const memoryWriteFor = Effect.fn("BotService.memoryWriteFor")(function* (input: {
    readonly callerThreadId: ThreadId;
    readonly content: string;
    readonly botSlug?: BotSlug | undefined;
    readonly file: BotMemoryFile;
  }) {
    const caller = yield* resolveCaller(input.callerThreadId);
    if (caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    if (input.file !== "learnings" && caller.trust !== "owner_direct") {
      return yield* denied("委托运行期间核心记忆与人格只读。");
    }
    const target = yield* memoryTarget({ caller, botSlug: input.botSlug });
    return yield* withLock(
      botLocks,
      target.id,
      Effect.gen(function* () {
        // 锁内复核：等待期间 Bot 可能已被删除，不能把目录重新写活。
        yield* requireBot(target.id);
        const document = yield* memory.write({
          botId: target.id,
          file: input.file,
          content: input.content,
          trust: caller.trust,
        });
        yield* publish({
          type: "memory.updated",
          botId: target.id,
          file: input.file,
          memoryRevision: document.revision,
        });
        return yield* memoryDocuments(target.id, undefined, caller.trust);
      }),
    );
  });

  const memoryWriteCoreFor: BotService["Service"]["memoryWriteCoreFor"] = Effect.fn(
    "BotService.memoryWriteCoreFor",
  )(function* (input) {
    yield* requireOwnerDirectBot(input.callerThreadId);
    return yield* memoryWriteFor({ ...input, file: "core_memory" });
  });

  const soulUpdateFor: BotService["Service"]["soulUpdateFor"] = Effect.fn(
    "BotService.soulUpdateFor",
  )(function* (input) {
    yield* requireOwnerDirectBot(input.callerThreadId);
    return yield* memoryWriteFor({ ...input, file: "soul" });
  });

  const appendLearningFor: BotService["Service"]["appendLearningFor"] = Effect.fn(
    "BotService.appendLearningFor",
  )(function* (input) {
    const caller = yield* resolveCaller(input.callerThreadId);
    if (caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    const target = yield* memoryTarget({ caller, botSlug: input.botSlug });
    return yield* withLock(
      botLocks,
      target.id,
      Effect.gen(function* () {
        yield* requireBot(target.id);
        const document = yield* memory.appendLearning({
          botId: target.id,
          content: input.content,
          trust: caller.trust,
        });
        yield* publish({
          type: "memory.updated",
          botId: target.id,
          file: "learnings",
          memoryRevision: document.revision,
        });
        return yield* memoryDocuments(target.id, undefined, caller.trust);
      }),
    );
  });

  const requireSecretary = Effect.fn("BotService.requireSecretary")(function* (
    callerThreadId: ThreadId,
  ) {
    const caller = yield* resolveCaller(callerThreadId);
    if (caller.bot === null || caller.bot.role !== "secretary") {
      return yield* denied("该操作仅秘书 Bot 可执行。");
    }
    if (caller.trust !== "owner_direct") {
      return yield* denied("该操作只能在秘书 Bot 的直聊会话中执行。");
    }
    // 受限的跨环境链接很像“用户直聊”，但不能借此管理本环境的 Bot。
    const thread = yield* findCallerThread(callerThreadId);
    yield* assertFencedLinkNotManaging(thread);
    return { caller, thread };
  });

  const createBySecretary: BotService["Service"]["createBySecretary"] = Effect.fn(
    "BotService.createBySecretary",
  )(function* (input) {
    const { thread } = yield* requireSecretary(input.callerThreadId);
    yield* assertWithinCallerModes(callerModeLimits(thread), {
      runtimeMode: input.spec.runtimeMode ?? "approval-required",
      interactionMode: input.spec.interactionMode ?? "default",
    });
    return yield* createBot(input.spec, "secretary");
  });

  const updateBySecretary: BotService["Service"]["updateBySecretary"] = Effect.fn(
    "BotService.updateBySecretary",
  )(function* (input) {
    const { thread } = yield* requireSecretary(input.callerThreadId);
    const target = yield* requireBotBySlug(input.botSlug);
    if (!target.enabled && input.patch.enabled !== true) {
      return yield* new BotFailure({ code: "bot_disabled", message: "目标 Bot 已停用。" });
    }
    yield* assertWithinCallerModes(callerModeLimits(thread), {
      runtimeMode: input.patch.runtimeMode ?? target.runtimeMode,
      interactionMode: input.patch.interactionMode ?? target.interactionMode,
    });
    return yield* update({ botId: target.id, ...input.patch, avatar: undefined });
  });

  const deleteRequestBySecretary: BotService["Service"]["deleteRequestBySecretary"] = Effect.fn(
    "BotService.deleteRequestBySecretary",
  )(function* (input) {
    const { caller } = yield* requireSecretary(input.callerThreadId);
    if (caller.bot === null) return yield* denied("当前会话没有 Bot 身份。");
    const target = yield* requireBotBySlug(input.targetSlug);
    if (target.id === caller.bot.id) {
      return yield* new BotFailure({
        code: "self_delete_forbidden",
        message: "不能删除秘书 Bot 自己。",
      });
    }
    const pending = yield* store.listApprovals("pending");
    if (pending.some((approval) => approval.targetBotId === target.id)) {
      return yield* new BotFailure({
        code: "approval_pending",
        message: "该 Bot 已有待审批的删除请求。",
      });
    }
    const approval: BotDeleteApproval = {
      id: yield* BotStore.newApprovalId(),
      targetBotId: target.id,
      requestedByBotId: caller.bot.id,
      reason: input.reason,
      status: "pending",
      createdAt: yield* DateTime.now,
      resolvedAt: null,
    };
    yield* store.insertApproval(approval);
    yield* publish({ type: "deleteApproval.updated", approval });
    yield* Effect.logInfo("bot: 已创建删除审批", { approvalId: approval.id, target: target.id });
    return approval;
  });

  const notifySecretary = Effect.fn("BotService.notifySecretary")(function* (text: string) {
    const secretary = (yield* store.listBots({ role: "secretary", includeDisabled: true }))[0];
    if (secretary?.homeThreadId == null) return;
    yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(yield* randomUuidV4),
        threadId: secretary.homeThreadId,
        messageId: MessageId.make(yield* randomUuidV4),
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Bot 删除审批结果",
        },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(Effect.ignore);
  });

  const resolveDeleteApproval: BotService["Service"]["resolveDeleteApproval"] = Effect.fn(
    "BotService.resolveDeleteApproval",
  )(function* (input) {
    const approval = yield* store.getApproval(input.approvalId);
    if (approval === null) return yield* notFound("审批记录不存在。");
    if (approval.status !== "pending") {
      return yield* invalid("该审批已处理。");
    }
    return yield* withLock(
      botLocks,
      approval.targetBotId,
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        // UPDATE ... WHERE status = 'pending' 是唯一裁决权：并发的 reject/approve 只有一个能命中。
        const outcome = yield* store.resolveApprovalAtomic({
          approvalId: approval.id,
          decision: input.decision,
          resolvedAt: now,
        });
        if (!outcome.resolved || outcome.approval === null) {
          return yield* invalid("该审批已处理。");
        }
        const resolved = outcome.approval;
        if (input.decision === "reject") {
          yield* publish({ type: "deleteApproval.updated", approval: resolved });
          return { approval: resolved, deletedBotId: null, directoryCleaned: null };
        }
        let deletedBotId: BotId | null = null;
        let directoryCleaned: boolean | null = null;
        const deletedBot = outcome.deletedBot;
        if (deletedBot !== null) {
          deletedBotId = deletedBot.id;
          registry.untrackBot(deletedBot.id);
          directoryCleaned = yield* memory.removeDirectory(deletedBot.id);
          yield* publish({ type: "bot.deleted", botId: deletedBot.id });
          for (const binding of outcome.bindings) {
            yield* publish({
              type: "binding.updated",
              threadId: binding.threadId,
              binding: null,
            });
          }
          yield* notifySecretary(
            `【Bot 审批】已批准删除 Bot「${deletedBot.name}」（slug: ${deletedBot.slug}）。${
              directoryCleaned ? "记忆目录已清理。" : "记忆目录清理失败，请手动检查。"
            }`,
          );
        }
        yield* publish({ type: "deleteApproval.updated", approval: resolved });
        return { approval: resolved, deletedBotId, directoryCleaned };
      }),
    );
  });

  const listDeleteApprovals: BotService["Service"]["listDeleteApprovals"] = Effect.fn(
    "BotService.listDeleteApprovals",
  )(function* (input) {
    const approvals = yield* store.listApprovals(input.status);
    const entries = yield* Effect.forEach(approvals, (approval) =>
      store
        .getBot(approval.targetBotId)
        .pipe(
          Effect.flatMap((target) =>
            target === null
              ? Effect.succeed(null)
              : impactOf(target).pipe(
                  Effect.map((impact) => ({ approval, targetBot: target, impact })),
                ),
          ),
        ),
    );
    return entries.filter(
      (entry): entry is { approval: BotDeleteApproval; targetBot: Bot; impact: BotDeleteImpact } =>
        entry !== null,
    );
  });

  const listRuns: BotService["Service"]["listRuns"] = (input) => {
    if (
      input.limit !== undefined &&
      (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)
    ) {
      return Effect.fail(invalid("limit 必须是 1 到 100 的整数。"));
    }
    if (input.before !== undefined && !BotStore.isValidRunCursor(input.before)) {
      return Effect.fail(invalid("before 游标不合法。"));
    }
    return store.listRuns(input);
  };

  const catalog: BotService["Service"]["catalog"] = Effect.fn("BotService.catalog")(function* () {
    return yield* store.listBots({});
  });

  const snapshot = Effect.fn("BotService.snapshot")(function* () {
    const bots = yield* store.listBots({ includeDisabled: true });
    const entries = yield* Effect.forEach(bots, entryOf);
    const page = yield* store.listRuns({ limit: SNAPSHOT_RUN_LIMIT });
    return {
      bots: entries,
      bindings: registry.bindings(),
      runs: page.runs,
      deleteApprovals: yield* store.listApprovals("pending"),
      revision: yield* events.currentRevision,
    } satisfies BotSnapshot;
  });

  const subscribe: BotService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // 先登记队列再记下 revision：快照读库期间发生的更新 revision 都大于 beforeRev，
        // 会按序从队列重放，既不会丢帧也不会把旧事件倒灌到快照之前。
        const updates = yield* events.subscribe();
        const beforeRev = yield* events.currentRevision;
        const current = yield* snapshot();
        const first: BotStreamEvent = {
          type: "snapshot" as const,
          snapshot: { ...current, revision: beforeRev },
          revision: beforeRev,
        };
        return Stream.concat(
          Stream.make(first),
          updates.pipe(Stream.filter((event) => event.revision > beforeRev)),
        );
      }),
    );

  return BotService.of({
    resolveCaller,
    list,
    get,
    ensureSecretary,
    create,
    update,
    delete: deleteBot,
    memoryRead,
    memoryWrite,
    openHomeThread,
    listRuns,
    listDeleteApprovals,
    resolveDeleteApproval,
    subscribe,
    catalog,
    ask,
    runStatus,
    projectLaunchThread,
    memoryReadFor,
    memoryWriteCoreFor,
    soulUpdateFor,
    appendLearningFor,
    createBySecretary,
    updateBySecretary,
    deleteRequestBySecretary,
  });
});

export const layer = Layer.effect(BotService, make);
