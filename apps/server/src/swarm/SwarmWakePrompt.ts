import type { SwarmRolePreset } from "@t3tools/contracts";

export const PRESET_LABELS: Readonly<Record<SwarmRolePreset, string>> = {
  "ui-design": "视觉设计",
  frontend: "前端实现",
  backend: "后端实现",
  docs: "文档与契约",
  summary: "归纳汇总",
  escalation: "疑难升级",
};

export const brief = (input: {
  readonly title: string;
  readonly name: string;
  readonly presetLabel: string;
  readonly task: string;
  readonly workspaceLabel: string;
  readonly forkSummary?: string | undefined;
}): string =>
  [
    `【Swarm 任务简报 · ${input.title}】`,
    `你的花名：${input.name}（角色：${input.presetLabel}）。Coordinator 是发起本任务的线程。`,
    "任务：",
    input.task,
    ...(input.forkSummary === undefined ? [] : [`[继承上下文摘要：${input.forkSummary}；M3 启用]`]),
    `工作区：${input.workspaceLabel}`,
    "纪律：",
    "1) 严禁再启动子代理或调用 delegate_task；需要协作时在板面 @对方。",
    '2) 进度、结果与阻塞一律用 swarm 工具（action=post）发到公共板面，mentions 可填成员花名、"coordinator" 或 "all"；不要只在对话里回复。',
    "3) 被唤醒时：先用 swarm（action=board_read，afterSeq=<游标>）读取新帖；无需回复则直接结束本轮。",
    '4) 若工具列表中没有 swarm，先 tool_search("swarm")。全程使用简体中文。',
  ].join("\n");

export const wake = (input: {
  readonly title: string;
  readonly count: number;
  readonly minSeq: number;
  readonly maxSeq: number;
  readonly senders: ReadonlyArray<string>;
  readonly cursor: number;
}): string =>
  [
    `【Swarm 唤醒】${input.title}：板面有 ${input.count} 条 @你的新帖（seq ${input.minSeq}..${input.maxSeq}），来自 ${input.senders.join("、")}。`,
    `请用 swarm（action=board_read，afterSeq=${input.cursor}）读取；回复请用 swarm（action=post，mentions=[...]）。`,
    "无需回复则直接结束本轮。",
  ].join("\n");

export const coordinatorHalt = (input: {
  readonly title: string;
  readonly reason: string;
}): string =>
  [
    `【Swarm 熔断】${input.title} 已暂停：${input.reason}。`,
    "请检查板面与成员状态；确认后由用户恢复（swarm.stop action=resume）。",
  ].join("\n");
