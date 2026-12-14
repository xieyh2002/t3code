import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";

/** M1 opens the swarm tool to every non-subagent top-level thread; M2 narrows it to participants. */
const SWARM_MCP_OPEN_TO_TOP_LEVEL_THREADS = true;

/**
 * Synchronous `McpSchema.EnabledWhen`: outside clients and non-member subagent
 * threads never see the tool. The registry instance is injected so this module
 * stays a leaf of the MCP layer.
 */
export const makeEnabledWhen = (isParticipant: (threadId: ThreadId) => boolean) => (): boolean => {
  const fiber = Fiber.getCurrent();
  const scope =
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
  const thread = scope?.thread;
  if (thread === undefined) return false;
  if (isParticipant(thread.threadId)) return true;
  return SWARM_MCP_OPEN_TO_TOP_LEVEL_THREADS && thread.subagent !== true;
};
