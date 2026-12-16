import { BotRunId, EnvironmentId, ThreadId, type BotMemoryDocument } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { approval, binding, env, run, snapshot, specialist } from "./bot.test-fixtures";
import {
  botEntryTarget,
  botSearchFromUrl,
  emptyBotForm,
  memoryBytes,
  memoryCharacters,
  memoryReceipt,
  mergeRunPages,
  mergeTemplate,
  mountedMcp,
  reduceBotEvent,
  verifiedBinding,
} from "./state";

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
