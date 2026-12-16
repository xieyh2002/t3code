import {
  BotApprovalId,
  BotId,
  BotRunId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type BotMemoryDocument,
} from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { sameAvatar } from "./avatarState";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  approval,
  binding,
  env,
  projectTask,
  run,
  secretary,
  snapshot,
  specialist,
  threadShell,
} from "./bot.test-fixtures";
import {
  BOT_SIDEBAR_FOLDS_KEY,
  botEntryTarget,
  configChanges,
  createBotWorkbench,
  editBotConfig,
  botFeed,
  botLive,
  botRuntimeMode,
  botSearchFromUrl,
  botThread,
  emptyBotForm,
  memoryBytes,
  memoryCharacters,
  memoryReceipt,
  mergeRunPages,
  mergeTemplate,
  mountedMcp,
  partitionBotThreads,
  projectBotSidebar,
  readBotSidebarFolds,
  reconcileBotConfig,
  reduceBotEvent,
  removeDeletedBot,
  updateBotSidebarFolds,
  verifiedBinding,
  withBotSidebarCardExpanded,
} from "./state";

function mockBotSidebarStorage() {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
  });
  return { stored, [Symbol.dispose]: () => vi.unstubAllGlobals() };
}

describe("Bots 侧栏折叠偏好", () => {
  it("多个窗口从同一初始快照修改分区与不同环境的卡片时合并最新偏好", () => {
    using _storage = mockBotSidebarStorage();
    const peer = EnvironmentId.make("remote");
    const first = { folds: readBotSidebarFolds() };
    const second = { folds: readBotSidebarFolds() };
    updateBotSidebarFolds(first, (folds) =>
      withBotSidebarCardExpanded(folds, env, specialist.id, true),
    );
    updateBotSidebarFolds(second, (folds) => ({ ...folds, collapsed: true }));
    const updated = updateBotSidebarFolds(first, (folds) =>
      withBotSidebarCardExpanded(folds, peer, specialist.id, false),
    );
    expect(readBotSidebarFolds()).toEqual({
      collapsed: true,
      cards: [
        [env, specialist.id, true],
        [peer, specialist.id, false],
      ],
    });
    expect(updated.folds).toEqual(readBotSidebarFolds());
  });

  it("读取时按原顺序保留最后 200 条偏好，更新卡片后淘汰最早的卡片", () => {
    using storage = mockBotSidebarStorage();
    const storedCards = Array.from(
      { length: 205 },
      (_, index) => [env, BotId.make(`bot-${index}`), true] as const,
    );
    const raw = JSON.stringify({ collapsed: true, cards: storedCards });
    storage.stored.set(BOT_SIDEBAR_FOLDS_KEY, raw);
    const folds = readBotSidebarFolds();
    expect(folds).toEqual({ collapsed: true, cards: storedCards.slice(5) });
    expect(storage.stored.get(BOT_SIDEBAR_FOLDS_KEY)).toBe(raw);
    const updatedCard = BotId.make("bot-5");
    const updated = updateBotSidebarFolds({ folds }, (current) =>
      withBotSidebarCardExpanded(current, env, updatedCard, false),
    );
    updateBotSidebarFolds(updated, (current) =>
      withBotSidebarCardExpanded(current, env, secretary.id, true),
    );
    const { cards } = readBotSidebarFolds();
    expect(cards).toEqual([
      ...storedCards.slice(7),
      [env, updatedCard, false],
      [env, secretary.id, true],
    ]);
    expect(JSON.parse(storage.stored.get(BOT_SIDEBAR_FOLDS_KEY)!)).toEqual({
      collapsed: true,
      cards,
    });
  });

  it("将特殊环境和卡片标识作为普通字符串保存和更新", () => {
    using _storage = mockBotSidebarStorage();
    const special = ["__proto__", "constructor", "toString"].map(
      (value) => [EnvironmentId.make(value), BotId.make(value)] as const,
    );
    const initial = { folds: readBotSidebarFolds() };
    for (const [environmentId, botId] of special) {
      updateBotSidebarFolds(initial, (folds) =>
        withBotSidebarCardExpanded(folds, environmentId, botId, true),
      );
    }
    const [environmentId, botId] = special[0]!;
    updateBotSidebarFolds(initial, (folds) =>
      withBotSidebarCardExpanded(folds, environmentId, botId, false),
    );
    expect(readBotSidebarFolds().cards).toEqual([
      [...special[1]!, true],
      [...special[2]!, true],
      [environmentId, botId, false],
    ]);
  });

  it.each([
    null,
    "",
    "{",
    "null",
    "true",
    JSON.stringify({ collapsed: true }),
    JSON.stringify({ collapsed: "true", cards: [] }),
    JSON.stringify({ collapsed: true, cards: [[env, specialist.id, "false"]] }),
    JSON.stringify({ collapsed: true, cards: [[env, "", false]] }),
  ])("存储内容 %s 无法使用时回落默认值", (raw) => {
    vi.stubGlobal("window", { localStorage: { getItem: () => raw } });
    using _window = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    expect(readBotSidebarFolds()).toEqual({ collapsed: false, cards: [] });
  });

  it("浏览器禁止存储访问时安全读取和写入", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new DOMException("Access denied", "SecurityError");
      },
    });
    using _window = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const folds = readBotSidebarFolds();
    expect(folds).toEqual({ collapsed: false, cards: [] });
    const updated = updateBotSidebarFolds({ folds }, (current) => ({
      ...current,
      collapsed: true,
    }));
    expect(
      updateBotSidebarFolds(updated, (current) =>
        withBotSidebarCardExpanded(current, env, specialist.id, true),
      ).folds,
    ).toEqual({ collapsed: true, cards: [[env, specialist.id, true]] });
  });
});

describe("Bot 环境事件", () => {
  it("忽略首帧前、重复和乱序事件，允许单调跳号", () => {
    const changed = {
      type: "binding.updated",
      threadId: binding.threadId,
      binding: null,
      revision: 9,
    } as const;
    expect(reduceBotEvent(null, changed)).toBeNull();
    const initial = reduceBotEvent(null, snapshot);
    const next = reduceBotEvent(initial, changed);
    expect(next?.revision).toBe(9);
    expect(next?.bindings.has(binding.threadId)).toBe(false);
    expect(reduceBotEvent(next, changed)).toBe(next);
    expect(reduceBotEvent(next, snapshot)).toBe(next);
  });

  it("删除与裁决交错时按审批和线程 ID 移除", () => {
    const initial = reduceBotEvent(null, snapshot);
    const removed = reduceBotEvent(initial, {
      type: "bot.deleted",
      botId: specialist.id,
      revision: 2,
    });
    const resolved = reduceBotEvent(removed, {
      type: "deleteApproval.updated",
      approval: { ...approval, status: "approved" },
      revision: 3,
    });
    expect(resolved?.approvals.size).toBe(0);
    expect(resolved?.bindings.size).toBe(0);
    expect(resolved?.runs.size).toBe(0);
    expect(initial?.approvals.size).toBe(1);
  });

  it("秘书删除事件和本地回执都清除其发起和收到的审批", () => {
    const received = {
      ...approval,
      id: BotApprovalId.make("received"),
      targetBotId: secretary.id,
      requestedByBotId: specialist.id,
    };
    const unrelated = {
      ...approval,
      id: BotApprovalId.make("unrelated"),
      requestedByBotId: specialist.id,
    };
    const initial = reduceBotEvent(null, {
      ...snapshot,
      snapshot: { ...snapshot.snapshot, deleteApprovals: [approval, received, unrelated] },
    });
    expect(initial).not.toBeNull();
    const event = reduceBotEvent(initial, {
      type: "bot.deleted",
      botId: secretary.id,
      revision: 2,
    });
    const receipt = removeDeletedBot(initial!, secretary.id);
    expect([...event!.approvals.values()]).toEqual([unrelated]);
    expect([...receipt.approvals.values()]).toEqual([unrelated]);
    expect(initial?.approvals.size).toBe(3);
  });

  it("同名 ID 按环境分别计数，优先选当前环境的待审请求", () => {
    const other = EnvironmentId.make("remote");
    const environments = [
      { id: env, supported: true, pending: [approval] },
      { id: other, supported: true, pending: [approval] },
    ];
    expect(botEntryTarget(environments, other, env)).toEqual({ env: other, approval: approval.id });
    expect(botEntryTarget(environments, null, env)).toEqual({ env, approval: approval.id });
    expect(
      botEntryTarget([{ id: other, supported: false, pending: [approval] }], other, env),
    ).toEqual({});
  });

  it("运行终态不被迟到页或旧状态覆盖", () => {
    const completed = { ...run, status: "completed" } as const;
    const another = { ...run, id: BotRunId.make("aa-earlier") };
    expect(mergeRunPages([[completed], [run, another]], [run])).toEqual([completed, another]);
  });
});

describe("Bot 线程与草稿", () => {
  it("只用共享首帧和更新后的绑定索引识别线程", () => {
    const registry = AtomRegistry.make({
      initialValues: [
        [botLive(env), null, { skipInitialRun: true }],
        [botFeed(env), null, { skipInitialRun: true }],
      ],
    });
    const boundThread = botThread({ environmentId: env, threadId: binding.threadId });
    const ordinaryThread = botThread({ environmentId: env, threadId: ThreadId.make("ordinary") });
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    expect(registry.get(boundThread)).toBeNull();
    expect(registry.get(ordinaryThread)).toBeNull();

    const feed = registry.ensureNode(botFeed(env));
    const initial = reduceBotEvent(null, snapshot);
    feed.setInitialValue(initial);
    expect(registry.get(boundThread)?.binding).toBe(binding);
    expect(registry.get(ordinaryThread)).toBeNull();

    feed.setInitialValue(
      reduceBotEvent(initial, {
        type: "binding.updated",
        revision: 2,
        threadId: binding.threadId,
        binding: null,
      }),
    );
    expect(registry.get(boundThread)).toBeNull();
  });

  it("切换实例后保留选中的执行模式并按新实例能力拦截提交", () => {
    const other = ProviderInstanceId.make("restricted");
    const providers = [
      {
        instanceId: specialist.providerInstanceId,
        supportedRuntimeModes: ["approval-required", "full-access"],
      },
      { instanceId: other, supportedRuntimeModes: ["full-access"] },
    ] as const;
    expect(
      botRuntimeMode("approval-required", specialist.providerInstanceId, providers).supported,
    ).toBe(true);
    expect(botRuntimeMode("approval-required", other, providers)).toEqual({
      modes: ["full-access"],
      supported: false,
    });
    expect(botRuntimeMode("full-access", other, providers).supported).toBe(true);
  });

  it("只识别三种已核验的合法绑定和信任组合", () => {
    expect(verifiedBinding(binding.threadId, binding, specialist, null)?.binding).toBe(binding);
    for (const kind of ["delegated_run", "project_task"] as const) {
      expect(
        verifiedBinding(
          binding.threadId,
          { ...binding, bindingKind: kind, callerTrust: "delegated" },
          specialist,
          null,
        ),
      ).not.toBeNull();
      expect(
        verifiedBinding(binding.threadId, { ...binding, bindingKind: kind }, specialist, null),
      ).toBeNull();
    }
    expect(
      verifiedBinding(binding.threadId, { ...binding, callerTrust: "delegated" }, specialist, null),
    ).toBeNull();
    expect(verifiedBinding(binding.threadId, null, specialist, null)).toBeNull();
    expect(verifiedBinding(ThreadId.make("regular"), binding, specialist, null)).toBeNull();
  });

  it("保存回执保留保存期间的新增输入", () => {
    const document: BotMemoryDocument = {
      botId: specialist.id,
      file: "core_memory",
      bytes: 3,
      writable: true,
      content: "文",
      updatedAt: null,
      revision: "before",
    };
    const saved = { ...document, content: "文😀", bytes: 7, revision: "after" };
    expect(memoryReceipt({ base: document, text: "文😀改" }, "文😀", saved)).toEqual({
      base: saved,
      text: "文😀改",
    });
    expect(memoryReceipt({ base: document, text: "文😀" }, "文😀", saved)).toBeUndefined();
    expect(memoryBytes("文😀")).toBe(7);
    expect(memoryCharacters("文👩‍💻")).toBe(2);
  });

  it("更换模板保留手改字段，取消挂载同时解除独占", () => {
    const form = {
      ...emptyBotForm,
      name: "My Bot",
      mcpServers: ["a", "b"],
      exclusiveMcpServers: ["a"],
    };
    expect(
      mergeTemplate(form, { name: "Preset", slug: "preset" }, new Set(["name"])),
    ).toMatchObject({ name: "My Bot", slug: "preset" });
    expect(mountedMcp(form, ["b"])).toMatchObject({ mcpServers: ["b"], exclusiveMcpServers: [] });
  });

  it("拒绝非法页签和文件，保留显式标识供错误提示使用", () => {
    expect(
      botSearchFromUrl({ env: " remote ", bot: " bot ", tab: "other", file: "/etc/passwd" }),
    ).toEqual({ env: " remote ", bot: " bot " });
    expect(botSearchFromUrl({ tab: "config", file: "core_memory" })).toEqual({ tab: "config" });
  });
});

describe("Bot 分区投影", () => {
  it("按环境去重，首帧保护范围，撤绑后重新允许普通线程揭示", () => {
    const other = EnvironmentId.make("remote");
    const delegated = {
      ...projectTask,
      threadId: ThreadId.make("delegated"),
      bindingKind: "delegated_run",
    } as const;
    const home = threadShell(binding.threadId);
    const delegatedShell = threadShell(delegated.threadId);
    const task = threadShell(projectTask.threadId);
    const caller = threadShell(projectTask.callerThreadId!);
    const remote = threadShell(home.id, { environmentId: other });
    const shells = [home, task, delegatedShell, caller, remote];
    const route = { environmentId: env, threadId: home.id };
    const syncing = new Map([[env, { status: "syncing", bindings: undefined }]] as const);
    expect(partitionBotThreads(shells, syncing, route)).toEqual({
      threads: [remote],
      canRevealRoute: false,
    });
    const initial = reduceBotEvent(null, {
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        bindings: [binding, projectTask, delegated],
      },
    })!;
    const blocked = new Map([[env, { status: "ready", bindings: initial.bindings }]] as const);
    expect(partitionBotThreads(shells, blocked, route)).toEqual({
      threads: [caller, remote],
      canRevealRoute: false,
    });
    const released = reduceBotEvent(initial, {
      type: "binding.updated",
      threadId: home.id,
      binding: null,
      revision: 2,
    })!;
    const free = new Map([[env, { status: "ready", bindings: released.bindings }]] as const);
    expect(partitionBotThreads(shells, free, route)).toEqual({
      threads: [home, caller, remote],
      canRevealRoute: true,
    });
    const unsupported = new Map([[env, { status: "hidden", bindings: undefined }]] as const);
    expect(partitionBotThreads(shells, unsupported, route)).toEqual({
      threads: shells,
      canRevealRoute: true,
    });
    const failed = new Map([[env, { status: "failed", bindings: undefined }]] as const);
    expect(partitionBotThreads(shells, failed, route)).toEqual({
      threads: shells,
      canRevealRoute: false,
    });
  });

  it("合并首帧聚合和实时线程，每个线程最多贡献一次工作和待处理计数", () => {
    const older = {
      ...projectTask,
      threadId: ThreadId.make("older"),
      runId: BotRunId.make("older-run"),
    };
    const unknown = { ...projectTask, threadId: ThreadId.make("unknown"), runId: null };
    const initial = reduceBotEvent(null, {
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        bots: [{ bot: specialist, activeRunCount: 3, pendingApprovalCount: 1 }],
        bindings: [binding, projectTask, older, unknown],
        runs: [run, { ...run, id: BotRunId.make("same-thread") }],
      },
    })!;
    const home = threadShell(binding.threadId, { hasPendingUserInput: true, remoteWorking: true });
    const task = threadShell(run.threadId, { pendingGuestMessageCount: 1 });
    const settled = threadShell(older.threadId, {
      hasPendingApprovals: true,
      updatedAt: "2026-10-01T13:00:00.000Z",
    });
    const shells = [
      home,
      settled,
      task,
      threadShell(run.threadId, { environmentId: EnvironmentId.make("remote") }),
    ];
    const [card] = projectBotSidebar(env, initial, shells, true);
    expect(card).toMatchObject({
      workingCount: 3,
      needsYouCount: 3,
      home: { needsYou: true },
      approvals: [approval],
    });
    expect(card?.tasks.map(({ binding, state }) => [binding.threadId, state])).toEqual([
      [older.threadId, "needs_you"],
      [projectTask.threadId, "needs_you"],
      [unknown.threadId, "unknown"],
    ]);
    const completed = reduceBotEvent(initial, {
      type: "run.updated",
      revision: 2,
      run: { ...run, id: older.runId!, threadId: older.threadId, status: "completed" },
    })!;
    expect(projectBotSidebar(env, completed, shells, true)[0]?.workingCount).toBe(2);
    expect(projectBotSidebar(env, completed, shells, false)[0]?.workingCount).toBe(0);
  });
});

it("历史运行仅关联对应 Bot 和线程，迟到活动页不覆盖已核实的终态", () => {
  const finished = {
    ...run,
    status: "failed" as const,
    task: "Confirmed terminal status",
    startedAt: snapshot.snapshot.bots[0]!.bot.createdAt,
    finishedAt: snapshot.snapshot.bots[0]!.bot.updatedAt,
  };
  const initial = reduceBotEvent(null, {
    ...snapshot,
    snapshot: { ...snapshot.snapshot, bindings: [binding, projectTask], runs: [finished] },
  })!;
  const history = new Map([[specialist.id, [[run, { ...run, threadId: binding.threadId }]]]]);
  const [card] = projectBotSidebar(env, initial, [], true, history).filter(
    ({ bot }) => bot.id === specialist.id,
  );
  expect(card?.tasks).toMatchObject([
    { title: "Confirmed terminal status", state: "failed", working: false },
  ]);
  expect(card?.home?.run).toBeUndefined();
});

it("头像草稿识别 Blob 身份，只有返回已保存来源时才清除改动", () => {
  const registry = AtomRegistry.make();
  const workbench = createBotWorkbench();
  const clean = registry.get(workbench);
  const preset = { kind: "preset", mascot: "owl", accent: "info" } as const;
  const saved = { ...specialist, avatar: preset };
  const image = {
    kind: "local",
    blob: new Blob(["test"]),
    mimeType: "image/png",
    revision: "1111111111111111",
    dataUrl: "data:image/png;base64,dGVzdA==",
  } as const;
  const second = { ...image, blob: new Blob(["test"]) };
  expect(sameAvatar(image, second)).toBe(false);
  const selected = editBotConfig(clean, saved, { avatar: image, name: "Renamed" });
  const reselected = editBotConfig(selected, saved, { avatar: second });
  expect(reselected.config.avatar).toBe(second);
  expect(configChanges(saved, reselected.config)).toEqual({
    botId: saved.id,
    name: "Renamed",
    avatar: { kind: "custom", dataUrl: image.dataUrl },
  });
  const restored = editBotConfig(reselected, saved, { avatar: { kind: "default" } });
  expect(configChanges(saved, restored.config).avatar).toEqual({ kind: "default" });
  expect(editBotConfig(restored, saved, { avatar: { ...preset } }).config).toEqual({
    name: "Renamed",
  });
  expect(editBotConfig(clean, specialist, { avatar: { kind: "default" } }).config).toEqual({});
  registry.dispose();
});

it("协调已匹配远端的配置草稿时保留新增和改写的字段", () => {
  const registry = AtomRegistry.make();
  const clean = registry.get(createBotWorkbench());
  registry.dispose();
  const avatar = { kind: "preset", mascot: "owl", accent: "info" } as const;
  const remote = { ...specialist, name: "Renamed", avatar };
  const submitted = editBotConfig(clean, specialist, { name: " Renamed ", avatar });
  expect(configChanges(remote, submitted.config)).toEqual({ botId: specialist.id });
  expect(reconcileBotConfig(submitted, remote, submitted.config).config).toEqual({});

  const concurrent = editBotConfig(submitted, specialist, {
    avatar: { ...avatar, accent: "guest" },
    description: "New description",
  });
  expect(reconcileBotConfig(concurrent, remote, submitted.config).config).toEqual({
    avatar: { ...avatar, accent: "guest" },
    description: "New description",
  });
});
