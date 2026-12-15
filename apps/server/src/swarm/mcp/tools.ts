import {
  OrchestratorMcpFailure,
  SwarmFailure,
  SwarmMcpInput,
  SwarmMcpResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as SwarmRegistry from "../SwarmRegistry.ts";
import * as SwarmService from "../SwarmService.ts";
import * as SwarmMcpVisibility from "./SwarmMcpVisibility.ts";

export const enabledWhen = SwarmMcpVisibility.makeEnabledWhen(SwarmRegistry.shared.isParticipant);

const SwarmTool = Tool.make("swarm", {
  description:
    "Team board for THIS thread's swarm. actions: status lists members; diff shows a member's pending worktree changes; merge begin/done/abort gates serial merging. Coordinator: init, add members, overview_update, model switch, kill. All: post with mentions (member name, all, coordinator); board_read afterSeq. Reply on the board; nothing to say, end your turn.",
  parameters: SwarmMcpInput,
  success: SwarmMcpResult,
  failure: Schema.Union([SwarmFailure, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    SwarmService.SwarmService,
    ThreadManagement.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Swarm 团队板面")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, enabledWhen);

export const SwarmToolkit = Toolkit.make(SwarmTool);
