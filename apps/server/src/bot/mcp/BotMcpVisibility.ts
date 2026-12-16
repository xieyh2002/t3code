import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";

/**
 * 同步 `McpSchema.EnabledWhen`：外部 MCP 客户端与原生子代理不可见，
 * 其余顶层线程都可见（专业 Bot 目录全局暴露）。
 */
export const makeEnabledWhen = (_isBotThread?: (threadId: ThreadId) => boolean) => (): boolean => {
  const fiber = Fiber.getCurrent();
  const scope =
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
  const thread = scope?.thread;
  if (thread === undefined) return false;
  if (thread.subagent === true) return false;
  return true;
};

export const enabledWhen = makeEnabledWhen();
