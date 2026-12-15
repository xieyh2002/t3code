import {
  type SwarmGroup,
  SwarmMcpMemberSpec,
  type SwarmMcpInput,
  type SwarmMcpResult,
  SwarmMcpTarget,
  SwarmFailure,
  type SwarmMention,
  SwarmTimelineEntry,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as SwarmService from "../SwarmService.ts";
import { SwarmToolkit } from "./tools.ts";

const invalid = (message: string) => new SwarmFailure({ code: "invalid_request", message });

const SwarmGroupSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  owner: Schema.NullOr(Schema.String),
  status: Schema.Literals(["todo", "in_progress", "blocked", "done"]),
  note: Schema.optional(Schema.String),
});

const decodeGroups = Schema.decodeUnknownSync(Schema.Array(SwarmGroupSchema));
const decodeTimeline = Schema.decodeUnknownSync(Schema.Array(SwarmTimelineEntry));
const decodeMembers = Schema.decodeUnknownSync(Schema.Array(SwarmMcpMemberSpec));
const decodeTarget = Schema.decodeUnknownSync(SwarmMcpTarget);

const swarmIdOfCaller = Effect.fn("SwarmMcp.swarmIdOfCaller")(function* (
  caller: SwarmService.SwarmCaller,
) {
  if (caller.kind === "coordinator" || caller.kind === "member") {
    return caller.swarmId;
  }
  return yield* new SwarmFailure({
    code: "not_member",
    message: "你尚未加入任何 Swarm。",
  });
});

const dispatch = Effect.fn("SwarmMcp.dispatch")(function* (input: SwarmMcpInput) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* new SwarmFailure({ code: "not_member", message: "swarm 需要线程身份。" });
  }
  const swarm = yield* SwarmService.SwarmService;
  const caller = swarm.resolveCaller(thread.threadId);

  switch (input.action) {
    case "init": {
      if (input.title === undefined) return yield* invalid("缺少 title。");
      const created = yield* swarm.init({
        caller,
        title: input.title,
        ...(input.goal === undefined ? {} : { goal: input.goal }),
        ...(input.budget === undefined ? {} : { budget: input.budget }),
      });
      return {
        action: "init",
        summary: `已创建 Swarm「${created.title}」。`,
        swarm: created,
      } satisfies SwarmMcpResult;
    }
    case "title": {
      if (input.title === undefined) return yield* invalid("缺少 title。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const renamed = yield* swarm.rename({ caller, swarmId, title: input.title });
      return {
        action: "title",
        summary: `Swarm 已重命名为「${renamed.title}」。`,
        swarm: renamed,
      } satisfies SwarmMcpResult;
    }
    case "overview_update": {
      const swarmId = yield* swarmIdOfCaller(caller);
      if (input.goal === undefined && input.groups === undefined && input.timeline === undefined) {
        return yield* invalid("至少提供 goal / groups / timeline 之一。");
      }
      const groups =
        input.groups === undefined
          ? undefined
          : yield* Effect.try({
              try: () => decodeGroups(input.groups) as ReadonlyArray<SwarmGroup>,
              catch: () => invalid("groups 结构不合法。"),
            });
      const timeline =
        input.timeline === undefined
          ? undefined
          : yield* Effect.try({
              try: () => decodeTimeline(input.timeline) as ReadonlyArray<SwarmTimelineEntry>,
              catch: () => invalid("timeline 结构不合法。"),
            });
      const overview = yield* swarm.updateOverview({
        caller,
        swarmId,
        ...(input.goal === undefined ? {} : { goalMarkdown: input.goal }),
        ...(groups === undefined ? {} : { groups }),
        ...(timeline === undefined ? {} : { timeline }),
      });
      return {
        action: "overview_update",
        summary: `总览已更新到 revision ${overview.revision}。`,
        overview,
      } satisfies SwarmMcpResult;
    }
    case "add": {
      if (input.members === undefined || input.members.length === 0) {
        return yield* invalid("缺少 members。");
      }
      const swarmId = yield* swarmIdOfCaller(caller);
      const specs = yield* Effect.try({
        try: () => decodeMembers(input.members),
        catch: () => invalid("members 结构不合法。"),
      });
      const members = yield* swarm.addMembers({ caller, swarmId, members: specs });
      return {
        action: "add",
        summary: `已加入 ${members.length} 名成员。`,
        members,
      } satisfies SwarmMcpResult;
    }
    case "post": {
      if (input.body === undefined) return yield* invalid("缺少 body。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const result = yield* swarm.post({
        caller,
        swarmId,
        body: input.body,
        mentions: (input.mentions ?? []) as ReadonlyArray<SwarmMention>,
      });
      return {
        action: "post",
        summary: `已发帖 seq ${result.message.seq}。`,
        messages: [result.message],
        wakes: result.wakes,
      } satisfies SwarmMcpResult;
    }
    case "board_read": {
      const swarmId = yield* swarmIdOfCaller(caller);
      const result = yield* swarm.readBoard({
        caller,
        swarmId,
        ...(input.afterSeq === undefined ? {} : { afterSeq: input.afterSeq }),
      });
      return {
        action: "board_read",
        summary: `读取 ${result.messages.length} 条板面消息。`,
        messages: result.messages,
        nextSeq: result.nextSeq,
      } satisfies SwarmMcpResult;
    }
    case "status": {
      const swarmId = yield* swarmIdOfCaller(caller);
      const snapshot = yield* swarm.get(swarmId);
      return {
        action: "status",
        summary: `${snapshot.members.length} 名成员，剩余轮次 ${snapshot.swarm.budget.maxTurns - snapshot.swarm.totalTurnsUsed}。`,
        swarm: snapshot.swarm,
        members: snapshot.members,
      } satisfies SwarmMcpResult;
    }
    case "model": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      if (input.target === undefined) return yield* invalid("缺少 target。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const target = yield* Effect.try({
        try: () => decodeTarget(input.target),
        catch: () => invalid("target 结构不合法。"),
      });
      const member = yield* swarm.switchModel({
        caller,
        swarmId,
        memberName: input.name,
        target,
      });
      return {
        action: "model",
        summary: `成员 ${member.name} 的模型已切换为 ${member.providerInstanceId}/${member.model}。`,
        members: [member],
      } satisfies SwarmMcpResult;
    }
    case "diff": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const diff = yield* swarm.memberDiff({
        caller,
        swarmId,
        memberName: input.name,
      });
      return {
        action: "diff",
        summary: `成员 ${diff.memberName} 有 ${diff.files.length} 个文件改动${
          diff.truncated ? "（补丁已截断）" : ""
        }。`,
        diff,
      } satisfies SwarmMcpResult;
    }
    case "merge": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      if (input.mergeAction === undefined) return yield* invalid("缺少 mergeAction。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const members = yield* swarm.mergeControl({
        caller,
        swarmId,
        memberName: input.name,
        action: input.mergeAction,
      });
      return {
        action: "merge",
        summary:
          input.mergeAction === "begin"
            ? `成员 ${input.name} 开始合流。`
            : input.mergeAction === "done"
              ? `成员 ${input.name} 已完成合流。`
              : `成员 ${input.name} 已放弃合流。`,
        members,
      } satisfies SwarmMcpResult;
    }
    case "kill": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      const swarmId = yield* swarmIdOfCaller(caller);
      const members = yield* swarm.killMember({
        caller,
        swarmId,
        memberName: input.name,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      });
      return {
        action: "kill",
        summary: `已结束成员 ${input.name}。`,
        members,
      } satisfies SwarmMcpResult;
    }
  }
});

export const layer = McpToolAccess.toLayer(SwarmToolkit, {
  swarm: McpToolAccess.actsAsCaller(dispatch),
});
