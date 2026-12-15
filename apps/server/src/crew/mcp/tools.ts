import {
  OrchestratorMcpFailure,
  CrewFailure,
  CrewMcpInput,
  CrewMcpResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as CrewRegistry from "../CrewRegistry.ts";
import * as CrewService from "../CrewService.ts";
import * as CrewMcpVisibility from "./CrewMcpVisibility.ts";

export const enabledWhen = CrewMcpVisibility.makeEnabledWhen(CrewRegistry.shared.isParticipant);

const CrewTool = Tool.make("crew", {
  description:
    "Team board for THIS thread's crew. actions: status lists members; diff shows a member's pending worktree changes; merge begin/done/abort gates serial merging. Coordinator: init, add members, overview_update, model switch, kill. All: post with mentions (member name, all, coordinator); board_read afterSeq. Reply on the board; nothing to say, end your turn.",
  parameters: CrewMcpInput,
  success: CrewMcpResult,
  failure: Schema.Union([CrewFailure, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    CrewService.CrewService,
    ThreadManagement.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Crew 团队板面")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, enabledWhen);

export const CrewToolkit = Toolkit.make(CrewTool);
