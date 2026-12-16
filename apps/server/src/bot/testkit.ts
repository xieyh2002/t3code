import {
  type Bot,
  type BotStreamEvent,
  type BotSlug,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2AppThread,
  type OrchestrationV2LinkOrigin,
  type OrchestrationV2ThreadProjection,
  ProjectId,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as ServerConfig from "../config.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as BotEvents from "./BotEvents.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotRegistry from "./BotRegistry.ts";
import * as BotService from "./BotService.ts";
import * as BotStore from "./BotStore.ts";
import { stub } from "../crew/testkit.ts";

const PROJECT = ProjectId.make("project:1");
const SCRATCH = ProjectId.make("project:scratch");
export const PROVIDER = "claude" as ProviderInstanceId;
const MODEL = {
  instanceId: PROVIDER,
  model: "claude-sonnet-5-5",
  options: [],
} as const satisfies ModelSelection;

export interface TestThreadModes {
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly linkOrigin?: OrchestrationV2LinkOrigin | undefined;
}

export interface BotHarness {
  readonly service: BotService.BotService["Service"];
  readonly store: BotStore.BotStore["Service"];
  readonly registry: BotRegistry.BotRegistry["Service"];
  readonly memory: BotMemory.BotMemory["Service"];
  readonly captured: Ref.Ref<ReadonlyArray<BotStreamEvent>>;
  readonly launches: Ref.Ref<ReadonlyArray<ThreadLaunch.ThreadLaunchInput>>;
  readonly dispatched: Ref.Ref<ReadonlyArray<string>>;
  readonly preboundChecks: Ref.Ref<ReadonlyArray<boolean>>;
  readonly failLaunch: Ref.Ref<boolean>;
  readonly notRepository: Ref.Ref<boolean>;
  /** 线程 id → 覆盖的运行时/交互模式与链接来源；未登记的线程按 approval-required/default。 */
  readonly threadModes: Ref.Ref<ReadonlyMap<string, TestThreadModes>>;
  /** 这些 Home 线程的当前轮次由非用户（Bot/计划任务）触发。 */
  readonly agentTriggeredThreads: Ref.Ref<ReadonlySet<string>>;
  readonly stateDir: string;
}

export interface BotHarnessOptions {
  readonly defaultModelSelection?: ModelSelection | null | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly decorateStore?:
    | ((store: BotStore.BotStore["Service"]) => BotStore.BotStore["Service"])
    | undefined;
}

export const withHarness = <A, E>(
  body: (
    harness: BotHarness,
  ) => Effect.Effect<
    A,
    E,
    | BotService.BotService
    | BotStore.BotStore
    | BotRegistry.BotRegistry
    | BotEvents.BotEvents
    | BotMemory.BotMemory
  >,
  options?: BotHarnessOptions,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-service-" });
      const stateDir = path.join(baseDir, "userdata");
      const captured = yield* Ref.make<ReadonlyArray<BotStreamEvent>>([]);
      const launches = yield* Ref.make<ReadonlyArray<ThreadLaunch.ThreadLaunchInput>>([]);
      const dispatched = yield* Ref.make<ReadonlyArray<string>>([]);
      const preboundChecks = yield* Ref.make<ReadonlyArray<boolean>>([]);
      const failLaunch = yield* Ref.make(false);
      const notRepository = yield* Ref.make(false);
      const threads = yield* Ref.make<Map<string, true>>(new Map());
      const threadModes = yield* Ref.make<ReadonlyMap<string, TestThreadModes>>(new Map());
      const agentTriggeredThreads = yield* Ref.make<ReadonlySet<string>>(new Set());

      const baseStoreLayer = BotStore.layerWithSqlite(path.join(baseDir, "bot.sqlite"));
      const decorateStore = options?.decorateStore;
      const storeLayer =
        decorateStore === undefined
          ? baseStoreLayer
          : Layer.effect(
              BotStore.BotStore,
              Effect.gen(function* () {
                const store = yield* BotStore.BotStore;
                return decorateStore(store);
              }),
            ).pipe(Layer.provide(baseStoreLayer));
      const registryLayer = BotRegistry.layer.pipe(Layer.provide(storeLayer));
      const configLayer = ServerConfig.layerTest(process.cwd(), baseDir);
      const memoryLayer = BotMemory.layer.pipe(Layer.provide(configLayer));
      const infra = Layer.mergeAll(storeLayer, registryLayer, memoryLayer, BotEvents.layer);

      const launchLayer = Layer.unwrap(
        Effect.gen(function* () {
          const store = yield* BotStore.BotStore;
          const registry = yield* BotRegistry.BotRegistry;
          return stub(ThreadLaunch.ThreadLaunchService, {
            launch: Effect.fn("testkit.launch")(function* (input) {
              const binding =
                input.threadId === undefined ? null : yield* store.getBinding(input.threadId);
              const tracked =
                input.threadId === undefined ? null : registry.bindingByThread(input.threadId);
              yield* Ref.update(preboundChecks, (all) => [
                ...all,
                binding !== null && tracked !== null,
              ]);
              if (yield* Ref.get(failLaunch)) {
                return yield* new ThreadLaunch.ThreadLaunchError({
                  operation: "create-thread",
                  commandId: input.commandId,
                  projectId: input.projectId,
                  cause: new Error("模拟启动失败"),
                });
              }
              yield* Ref.update(launches, (all) => [...all, input]);
              const threadId = input.threadId ?? ThreadId.make(`thread:${input.commandId}`);
              yield* Ref.update(threads, (map) => new Map(map).set(threadId, true));
              return { threadId, resumed: false } as unknown as ThreadLaunch.ThreadLaunchResult;
            }),
            checkWorktreeBase: Effect.fn("testkit.checkWorktreeBase")(function* (input) {
              if (yield* Ref.get(notRepository)) {
                return yield* new ThreadLaunch.ThreadLaunchNotRepositoryError({
                  projectId: input.projectId,
                  projectTitle: "演示项目",
                  workspaceRoot: "/repo",
                });
              }
            }),
          });
        }),
      ).pipe(Layer.provide(Layer.mergeAll(storeLayer, registryLayer)));

      const idLayer = IdAllocator.layer.pipe(Layer.provide(SecureRandom.layerWebCrypto));

      const settingsValue = {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection:
          options?.defaultModelSelection === undefined ? MODEL : options.defaultModelSelection,
        defaultRuntimeMode: "approval-required" as const,
      };

      const baseDependencies = Layer.mergeAll(
        launchLayer,
        idLayer,
        configLayer,
        stub(ThreadManagement.ThreadManagementService, {
          dispatch: Effect.fn("testkit.dispatch")(function* (command) {
            if (command.type === "message.dispatch") {
              yield* Ref.update(dispatched, (all) => [...all, command.text]);
            }
            return { storedEvents: [] } as never;
          }),
        }),
        stub(ProjectionStore.ProjectionStoreV2, {
          findThread: Effect.fn("testkit.findThread")(function* (threadId) {
            const map = yield* Ref.get(threads);
            if (!map.has(threadId)) return null;
            const modes = (yield* Ref.get(threadModes)).get(threadId);
            return {
              id: threadId,
              settledAt: null,
              runtimeMode: modes?.runtimeMode ?? "approval-required",
              interactionMode: modes?.interactionMode ?? "default",
              ...(modes?.linkOrigin === undefined ? {} : { linkOrigin: modes.linkOrigin }),
            } as unknown as OrchestrationV2AppThread;
          }),
          getThreadSnapshot: Effect.fn("testkit.getThreadSnapshot")(function* (threadId) {
            const map = yield* Ref.get(threads);
            if (!map.has(threadId)) {
              return yield* new ProjectionStore.ProjectionStoreThreadNotFoundError({
                threadId,
              });
            }
            const agentTriggered = (yield* Ref.get(agentTriggeredThreads)).has(threadId);
            const run = {
              id: "run:test",
              threadId,
              ordinal: 1,
              userMessageId: "message:test",
              status: "completed",
            };
            const trigger = {
              id: "message:test",
              threadId,
              runId: "run:test",
              role: "user",
              text: "来自代理",
              createdBy: agentTriggered ? "agent" : "user",
              creationSource: agentTriggered ? "mcp" : "server",
            };
            return {
              schemaVersion: 1,
              snapshotSequence: 0,
              projection: {
                runs: agentTriggered ? [run] : [],
                messages: agentTriggered ? [trigger] : [],
              },
            } as unknown as {
              readonly schemaVersion: number;
              readonly snapshotSequence: number;
              readonly projection: OrchestrationV2ThreadProjection;
            };
          }),
        }),
        stub(ServerSettings.ServerSettingsService, {
          getSettings: Effect.succeed(settingsValue),
        }),
        stub(ProjectService.ProjectService, {
          listShells: () =>
            Effect.succeed([{ id: PROJECT } as unknown as OrchestrationProjectShell]),
        }),
        stub(ManagedProjectFolders.ManagedProjectFolders, {
          ensureScratchProject: Effect.succeed({ projectId: SCRATCH }),
        }),
      );

      const serviceLayer = BotService.layer.pipe(
        Layer.provideMerge(infra),
        Layer.provide(
          options?.providers === undefined
            ? baseDependencies
            : Layer.merge(
                baseDependencies,
                stub(ProviderRegistry.ProviderRegistry, {
                  getProviders: Effect.succeed(options.providers),
                }),
              ),
        ),
      );

      return yield* Effect.gen(function* () {
        const service = yield* BotService.BotService;
        const store = yield* BotStore.BotStore;
        const registry = yield* BotRegistry.BotRegistry;
        const memory = yield* BotMemory.BotMemory;
        const events = yield* BotEvents.BotEvents;
        yield* events.observe((event) =>
          Ref.update(captured, (all) => [...all, event]).pipe(Effect.asVoid),
        );
        return yield* body({
          service,
          store,
          registry,
          memory,
          captured,
          launches,
          dispatched,
          preboundChecks,
          failLaunch,
          notRepository,
          threadModes,
          agentTriggeredThreads,
          stateDir,
        });
      }).pipe(Effect.provide(serviceLayer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

const slug = (value: string) => value as BotSlug;

export const createSecretary = (service: BotService.BotService["Service"]) =>
  service.create({
    role: "secretary",
    slug: slug("secretary"),
    name: "秘书",
    providerInstanceId: PROVIDER,
    model: MODEL.model,
  });

export const createSpecialist = (service: BotService.BotService["Service"], slugName: string) =>
  service.create({
    role: "specialist",
    slug: slug(slugName),
    name: slugName,
    description: `${slugName} 专家`,
    providerInstanceId: PROVIDER,
    model: MODEL.model,
  });

export const createProjectBot = (service: BotService.BotService["Service"], slugName: string) =>
  service.create({
    role: "project",
    slug: slug(slugName),
    name: slugName,
    projectId: PROJECT,
    providerInstanceId: PROVIDER,
    model: MODEL.model,
  });

export const seedThread = Effect.fn("testkit.seedThread")(function* (
  store: BotStore.BotStore["Service"],
  registry: BotRegistry.BotRegistry["Service"],
  input: {
    readonly threadId: string;
    readonly botId: Bot["id"];
    readonly bindingKind: "home" | "delegated_run" | "project_task";
    readonly callerTrust: "owner_direct" | "delegated";
    readonly callerThreadId?: string | null;
    readonly callerBotId?: Bot["id"] | null;
  },
) {
  const binding = {
    threadId: ThreadId.make(input.threadId),
    botId: input.botId,
    bindingKind: input.bindingKind,
    callerTrust: input.callerTrust,
    callerThreadId:
      input.callerThreadId === undefined || input.callerThreadId === null
        ? null
        : ThreadId.make(input.callerThreadId),
    callerBotId: input.callerBotId ?? null,
    runId: null,
    createdAt: DateTime.makeUnsafe("2026-12-16T00:00:00.000Z"),
  } as const;
  yield* store.upsertBinding(binding);
  registry.trackBinding(binding);
  return binding;
});
