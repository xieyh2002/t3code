import { harness, PARENT } from "../SwarmService.testkit.ts";
import * as SwarmStore from "../SwarmStore.ts";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, SwarmId, ThreadId } from "@t3tools/contracts";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Layer from "effect/Layer";
import { stub } from "../testkit.ts";
import { McpSchema, McpServer } from "effect/ai";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import { DeviceService } from "../../device/DeviceService.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { GitManager } from "../../git/GitManager.ts";
import { GitWorkflowService } from "../../git/GitWorkflowService.ts";
import { HostResources } from "../../resourceTelemetry/HostResources.ts";
import { McpSignIn } from "../../mcpApps/McpSignIn.ts";
import { TaskFolders } from "../../workspace/TaskFolders.ts";
import { WorkspaceFolders } from "../../workspace/WorkspaceFolders.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as SwarmService from "../SwarmService.ts";
import * as ToolFailures from "../../mcp/ToolFailures.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { PreviewAutomationBroker } from "../../mcp/PreviewAutomationBroker.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ProviderAdapterRegistryV2 } from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { ThreadIssueService } from "../../orchestration-v2/ThreadIssueService.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import { ThreadImportService } from "../../orchestration-v2/ThreadImportService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { ThreadSearch } from "../../orchestration-v2/ThreadSearch.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as HandoffTestkit from "../../peer/handoff/ThreadHandoff.testkit.ts";
import { PeerForwarding } from "../../peer/PeerForwarding.ts";
import { PeerLinkRequests } from "../../peer/PeerLinkRequests.ts";
import { PeerLinks } from "../../peer/PeerLinks.ts";
import { RemoteDelegation } from "../../peer/RemoteDelegation.ts";
import { PreviewManager } from "../../preview/Manager.ts";
import { PreviewBrowser } from "../../preview/PreviewBrowser.ts";
import { Workflows } from "../../workflows/Workflows.ts";
import { ManagedProjectFolders } from "../../project/ManagedProjectFolders.ts";
import { ProjectCloneTracker } from "../../project/ProjectCloneTracker.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { ProjectSetupScriptRunner } from "../../project/ProjectSetupScriptRunner.ts";
import { IssueService } from "../../issue/IssueService.ts";
import { PullRequestReviewGuideService } from "../../pullRequest/PullRequestReviewGuideService.ts";
import { PullRequestService } from "../../pullRequest/PullRequestService.ts";
import { ScheduledTaskService } from "../../scheduledTasks/ScheduledTaskService.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import { FeedbackStore } from "../../feedback/FeedbackStore.ts";
import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { SourceControlRepositoryService } from "../../sourceControl/SourceControlRepositoryService.ts";
import { GitVcsDriver } from "../../vcs/GitVcsDriver.ts";
import { VcsStatusBroadcaster } from "../../vcs/VcsStatusBroadcaster.ts";
import { DocumentText } from "../../provider/DocumentText.ts";
import { EnvironmentThemeService } from "../../environmentTheme.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import * as SwarmMcpVisibility from "./SwarmMcpVisibility.ts";
import * as SwarmRegistry from "../SwarmRegistry.ts";

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");

const toolHandlerServices = Layer.mergeAll(
  stub(AnalyticsService, {}),
  stub(AssetSigner, {}),
  stub(DeviceService, {}),
  stub(DocumentText, {}),
  stub(EnvironmentThemeService, {}),
  stub(GitVcsDriver, {}),
  stub(GitWorkflowService, {}),
  stub(HostResources, {}),
  stub(McpSignIn, {}),
  stub(TaskFolders, {}),
  stub(WorkspaceFolders, {}),
  stub(IssueService, {}),
  stub(ManagedProjectFolders, { namedProjectsRoot: "" }),
  stub(McpProviderSessions, {}),
  ThreadViewers.layer,
  stub(OrchestratorV2, {}),
  stub(PeerForwarding, {}),
  stub(PeerLinkRequests, {}),
  stub(PeerLinks, {}),
  stub(PreviewAutomationBroker, {}),
  stub(PreviewBrowser, {}),
  stub(PreviewManager, {}),
  stub(Workflows, {}),
  stub(ProjectCloneTracker, {}),
  stub(ProjectService, {}),
  stub(ProjectSetupScriptRunner, {}),
  stub(ProviderAdapterRegistryV2, {}),
  stub(ProviderRegistry, {}),
  stub(PullRequestReviewGuideService, {}),
  stub(PullRequestService, {}),
  stub(GitManager, {}),
  stub(RemoteDelegation, {}),
  stub(ScheduledTaskService, {}),
  stub(SecretRequests, {}),
  stub(FeedbackStore, {}),
  NodeSqliteClient.layer({ filename: ":memory:" }),
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-swarm-mcp-" }),
  stub(ServerEnvironment, {}),
  stub(ServerSecretStore, {}),
  stub(ServerSettingsService, {}),
  stub(SourceControlRepositoryService, {}),
  stub(ThreadIssueService, {}),
  stub(ThreadLaunchService, {}),
  stub(ThreadImportService, {}),
  HandoffTestkit.layerUnused,
  stub(ThreadManagementService, {}),
  stub(ThreadSearch, {}),
  stub(VcsStatusBroadcaster, {}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const DATE = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");

const threadScope = (
  threadId: string,
  options: { readonly subagent?: boolean } = {},
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "test",
  client: undefined,
  thread: {
    threadId: ThreadId.make(threadId),
    providerSessionId: "provider-session",
    providerInstanceId: "antigravity" as never,
    ...(options.subagent === true ? { subagent: true } : {}),
  },
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
});

const outsideScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "outside",
  client: undefined,
  thread: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

it.effect("layerTools does not offer the swarm tool", () =>
  Effect.gen(function* () {
    const mcp = yield* McpServer.McpServer;
    const names = mcp.tools.map((entry) => entry.tool.name);
    expect(names).not.toContain("swarm");
  }).pipe(
    Effect.provide(
      McpHttpServer.layerTools.pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(toolHandlerServices),
        Layer.provide(ToolFailures.layer),
      ),
    ),
  ),
);

it.effect("visibility follows participant state and rejects outside clients and subagents", () =>
  Effect.gen(function* () {
    const registry = SwarmRegistry.makeRegistry();
    const isParticipant = (threadId: ThreadId) => registry.isParticipant(threadId);
    registry.trackSwarm({
      id: SwarmId.make("swarm:1"),
      parentThreadId: ThreadId.make("thread:coordinator"),
      projectId: ProjectId.make("project"),
      title: "Swarm",
      status: "active",
      budget: { maxTurns: 10, pairPingPong: 3, maxMembers: 12 },
      totalTurnsUsed: 0,
      haltedReason: null,
      createdAt: DATE,
      updatedAt: DATE,
    });
    const check = (scope: McpInvocationContext.McpInvocationScope) =>
      Effect.sync(() => SwarmMcpVisibility.makeEnabledWhen(isParticipant)()).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
      );

    expect(yield* check(outsideScope)).toBe(false);
    expect(yield* check(threadScope("thread:coordinator"))).toBe(true);
    expect(yield* check(threadScope("thread:other-top-level"))).toBe(true);
    expect(yield* check(threadScope("thread:subagent", { subagent: true }))).toBe(false);
  }),
);

it.effect("the swarm layer registers exactly the swarm tool", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const tools = server.tools.filter((entry) => entry.tool.name === "swarm");
    expect(tools).toHaveLength(1);
    const tool = tools[0]?.tool;
    if (!tool) return yield* Effect.die("缺少已注册的工具");
    const { name, description, inputSchema } = tool;
    expect(utf8Bytes(JSON.stringify({ name, description, inputSchema }))).toBeLessThanOrEqual(2000);
  }).pipe(
    Effect.provide(
      McpHttpServer.layerSwarmRegistration.pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(ToolFailures.layer),
        Layer.provide(
          Layer.mergeAll(
            stub(SwarmService.SwarmService, {}),
            stub(ThreadManagementService, {}),
            stub(AnalyticsService, {}),
          ),
        ),
      ),
    ),
  ),
);
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

it.effect("顶层线程通过延迟代理搜索、建群、读取状态并持久化概览", () =>
  Effect.gen(function* () {
    const fixture = yield* harness;
    const registration = Layer.mergeAll(
      McpHttpServer.layerSwarmRegistration,
      McpHttpServer.layerToolSearch,
    ).pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provideMerge(fixture.layer),
      Layer.provide(fixture.threadManagementLayer),
      Layer.provide(ToolFailures.layer),
      Layer.provide(stub(AnalyticsService, {})),
    );
    yield* Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const call = (name: string, args: Record<string, unknown>) =>
        server.callTool({ name, arguments: args }).pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            ...threadScope(PARENT),
            toolExposure: "deferred-proxy",
          }),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
      const invoke = (args: Record<string, unknown>) =>
        call("tool_call", { name: "swarm", arguments: args });
      const search = yield* call("tool_search", { query: "swarm" });
      expect(search.structuredContent).toMatchObject({ tools: [{ name: "swarm" }] });
      const invalid = yield* invoke({ action: "init", title: "越界", budget: { maxMembers: 25 } });
      expect(invalid.isError).toBe(true);
      const failure = invalid.content[0];
      if (failure?.type !== "text") return yield* Effect.die("缺少错误信息");
      expect(JSON.parse(failure.text)).toMatchObject({
        _tag: "SwarmFailure",
        code: "invalid_request",
      });
      const created = yield* invoke({ action: "init", title: "联调" });
      expect(created.structuredContent).toMatchObject({
        action: "init",
        swarm: { title: "联调", status: "active" },
      });
      const service = yield* SwarmService.SwarmService;
      const caller = service.resolveCaller(PARENT);
      if (caller.kind !== "coordinator") return yield* Effect.die("未登记协调者");
      yield* invoke({
        action: "add",
        members: [{ name: "docs", preset: "docs", task: "编写文档" }],
      });
      expect((yield* invoke({ action: "status" })).structuredContent).toMatchObject({
        action: "status",
        swarm: { id: caller.swarmId, status: "active" },
        members: [{ name: "docs", status: "pending" }],
      });
      for (const [code, spec] of [
        [
          "forbidden_model",
          { name: "other", target: { role: "design", providerInstanceId: "codex", model: "aoko" } },
        ],
        ["name_taken", { name: "docs", preset: "docs" }],
      ] as const) {
        const rejected = yield* invoke({ action: "add", members: [{ ...spec, task: "测试" }] });
        expect(rejected.isError).toBe(true);
        const error = rejected.content[0];
        if (error?.type !== "text") return yield* Effect.die("缺少错误信息");
        expect(JSON.parse(error.text)).toMatchObject({ _tag: "SwarmFailure", code });
      }
      expect(yield* Ref.get(fixture.launches)).toHaveLength(1);
      const entry = { at: DateTime.formatIso(DATE), kind: "artifact", path: "notes.md" };
      const updated = yield* invoke({
        action: "overview_update",
        goal: "完成联调",
        timeline: [entry],
      });
      expect(updated.structuredContent).toMatchObject({
        action: "overview_update",
        overview: { goalMarkdown: "完成联调", timeline: [entry] },
      });
      const store = yield* SwarmStore.SwarmStore;
      yield* invoke({
        action: "add",
        members: [{ name: "front", preset: "frontend", task: "页面" }],
      });
      const front = (yield* store.listMembers(caller.swarmId)).find(
        (member) => member.name === "front",
      );
      if (!front) return yield* Effect.die("缺少前端成员");
      yield* store.updateMember({ memberId: front.id, status: "waiting" });
      expect(
        (yield* invoke({
          action: "model",
          name: "front",
          target: {
            role: "design",
            providerInstanceId: "codex",
            model: "gpt-6.3-astra",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        })).structuredContent,
      ).toMatchObject({ action: "model", members: [{ name: "front", model: "gpt-6.3-astra" }] });
      expect((yield* invoke({ action: "diff", name: "front" })).structuredContent).toMatchObject({
        action: "diff",
        diff: { memberName: "front", files: [{ path: "a.ts" }] },
      });
      expect(
        (yield* invoke({ action: "merge", name: "front", mergeAction: "begin" })).structuredContent,
      ).toMatchObject({
        action: "merge",
        members: expect.arrayContaining([
          expect.objectContaining({ name: "front", mergeStartedAt: expect.anything() }),
        ]),
      });
      expect(yield* store.getOverview(caller.swarmId)).toMatchObject({
        goalMarkdown: "完成联调",
        timeline: [{ ...entry, at: DATE }],
      });
    }).pipe(Effect.provide(registration));
  }),
);
