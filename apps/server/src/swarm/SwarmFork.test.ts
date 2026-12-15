import { expect, it } from "@effect/vitest";

import * as SwarmFork from "./SwarmFork.ts";

const headerOf = (sourceName: string) => `以下是从成员 ${sourceName} 继承的摘要，不是完整上下文。`;

it("会话摘要按四段顺序拼装并限制条数与单项长度", () => {
  const updates = Array.from({ length: 7 }, (_, index) => `近况${index + 1}`);
  const outputs = Array.from({ length: 5 }, (_, index) => `输出${index + 1}`);
  const summary = SwarmFork.buildForkSummary({
    sourceName: "docs",
    task: "编写契约",
    updates,
    outputs,
    status: "状态：waiting；已用轮次：1",
  });
  expect(summary.startsWith(headerOf("docs"))).toBe(true);
  expect(summary).toContain("① 原任务：\n编写契约");
  expect(summary).toContain("② 近况：");
  expect(summary.indexOf("② 近况：")).toBeLessThan(summary.indexOf("③ 最近输出："));
  expect(summary.indexOf("③ 最近输出：")).toBeLessThan(summary.indexOf("④ 当前状态："));
  expect(summary).toContain("- 近况3");
  expect(summary).toContain("- 近况7");
  expect(summary).not.toContain("- 近况1");
  expect(summary).not.toContain("- 近况2");
  expect(summary).toContain("- 输出3");
  expect(summary).toContain("- 输出5");
  expect(summary).not.toContain("- 输出1");
  expect(summary).not.toContain("- 输出2");
});

it("时间线与输出的单项上限分别为 1200 与 2000 字符", () => {
  const summary = SwarmFork.buildForkSummary({
    sourceName: "docs",
    updates: ["近".repeat(3000)],
    outputs: ["输".repeat(5000)],
    status: "ok",
  });
  const lines = summary.split("\n");
  const updateLine = lines.find((line) => line.startsWith("- 近"));
  const outputLine = lines.find((line) => line.startsWith("- 输"));
  expect(updateLine).toBeDefined();
  expect(outputLine).toBeDefined();
  expect(updateLine?.slice(2).length).toBe(SwarmFork.FORK_BOARD_POST_MAX_CHARS);
  expect(outputLine?.slice(2).length).toBe(SwarmFork.FORK_OUTPUT_MAX_CHARS);
  expect(summary.length).toBeLessThanOrEqual(SwarmFork.FORK_SUMMARY_MAX_CHARS);
});

it("超过 8000 字符时优先裁掉最近输出段，再裁近况段，保留原任务与当前状态", () => {
  const summary = SwarmFork.buildForkSummary({
    sourceName: "docs",
    task: "原始任务",
    updates: [
      "近".repeat(1200),
      "二".repeat(1200),
      "三".repeat(1200),
      "四".repeat(1200),
      "五".repeat(1200),
    ],
    outputs: ["甲".repeat(2000), "乙".repeat(2000), "丙".repeat(2000)],
    status: "状态：waiting",
  });
  expect(summary.length).toBeLessThanOrEqual(SwarmFork.FORK_SUMMARY_MAX_CHARS);
  expect(summary).toContain("① 原任务：\n原始任务");
  expect(summary).toContain("- 五");
  expect(summary).toContain("④ 当前状态：\n状态：waiting");
  expect(summary).not.toContain("甲");
  expect(summary).toContain("丙");
});

it("巨大原任务摘要也绝不超过 8000 字符且保留状态行", () => {
  const summary = SwarmFork.buildForkSummary({
    sourceName: "coordinator",
    task: "任".repeat(20000),
    updates: [],
    outputs: [],
    status: "Coordinator 线程：thread:parent",
  });
  expect(summary.length).toBeLessThanOrEqual(SwarmFork.FORK_SUMMARY_MAX_CHARS);
  expect(summary.startsWith(headerOf("coordinator"))).toBe(true);
  expect(summary).toContain("① 原任务：");
  expect(summary).toContain("④ 当前状态：\nCoordinator 线程：thread:parent");
});

it("没有原任务与输出时仍给出说明、近况与状态", () => {
  const summary = SwarmFork.buildForkSummary({
    sourceName: "docs",
    updates: ["进度一"],
    outputs: [],
    status: "状态：stopped",
  });
  expect(summary).toBe(
    [headerOf("docs"), "② 近况：", "- 进度一", "④ 当前状态：", "状态：stopped"].join("\n"),
  );
});
