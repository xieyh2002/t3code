/** 放在纯模块里，裁剪顺序无需启动服务即可测试。 */
export const FORK_SUMMARY_MAX_CHARS = 8000;
export const FORK_BOARD_POST_MAX_CHARS = 1200;
export const FORK_BOARD_POST_LIMIT = 5;
export const FORK_OUTPUT_MAX_CHARS = 2000;
const FORK_OUTPUT_LIMIT = 3;

export interface ForkSummaryInput {
  /** 来源成员花名；`coordinator` 表示父线程。 */
  readonly sourceName: string;
  /** ① 原任务简报，来源成员的首条 brief。 */
  readonly task?: string | undefined;
  /** ② 近况：按时间顺序给出，函数取最后 5 条。 */
  readonly updates: ReadonlyArray<string>;
  /** ③ 最近输出：按时间顺序给出，函数取最后 3 条。 */
  readonly outputs: ReadonlyArray<string>;
  /** ④ 当前状态，一行。 */
  readonly status: string;
}

const clip = (value: string, max: number): string =>
  value.length <= max ? value : value.slice(0, Math.max(0, max - 1)) + "…";

const normalize = (values: ReadonlyArray<string>, max: number): Array<string> =>
  values
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => clip(value, max));

const renderList = (values: ReadonlyArray<string>): string =>
  values.map((value) => `- ${value}`).join("\n");

/** 总上限 8000 字符。超限时先裁 ③ 最近输出，再裁 ② 近况，最后才动 ① 与 ④。 */
export const buildForkSummary = (input: ForkSummaryInput): string => {
  const header = `以下是从成员 ${input.sourceName} 继承的摘要，不是完整上下文。`;
  const updates = normalize(input.updates, FORK_BOARD_POST_MAX_CHARS).slice(-FORK_BOARD_POST_LIMIT);
  const outputs = normalize(input.outputs, FORK_OUTPUT_MAX_CHARS).slice(-FORK_OUTPUT_LIMIT);
  let task = input.task?.trim() ?? "";
  let status = input.status.trim();

  const assemble = (): string => {
    const lines: Array<string> = [header];
    if (task.length > 0) lines.push("① 原任务：", task);
    if (updates.length > 0) lines.push("② 近况：", renderList(updates));
    if (outputs.length > 0) lines.push("③ 最近输出：", renderList(outputs));
    if (status.length > 0) lines.push("④ 当前状态：", status);
    return lines.join("\n");
  };

  const trimOldest = (items: Array<string>): boolean => {
    const first = items[0];
    if (first === undefined) return false;
    const overage = assemble().length - FORK_SUMMARY_MAX_CHARS;
    if (overage <= 0) return false;
    if (first.length <= overage) {
      items.shift();
      return true;
    }
    items[0] = clip(first, first.length - overage);
    return true;
  };

  while (assemble().length > FORK_SUMMARY_MAX_CHARS) {
    if (outputs.length > 0) {
      trimOldest(outputs);
      continue;
    }
    if (updates.length > 0) {
      trimOldest(updates);
      continue;
    }
    if (task.length > 0) {
      const overage = assemble().length - FORK_SUMMARY_MAX_CHARS;
      task = overage >= task.length ? "" : clip(task, task.length - overage);
      continue;
    }
    if (status.length > 0) {
      const overage = assemble().length - FORK_SUMMARY_MAX_CHARS;
      status = overage >= status.length ? "" : clip(status, status.length - overage);
      continue;
    }
    break;
  }

  return clip(assemble(), FORK_SUMMARY_MAX_CHARS);
};
