import {
  type CrewGroup,
  CrewMcpMemberSpec,
  type CrewMcpInput,
  type CrewMcpResult,
  CrewMcpTarget,
  CrewFailure,
  type CrewMention,
  CrewTimelineEntry,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as CrewService from "../CrewService.ts";
import { CrewToolkit } from "./tools.ts";

const invalid = (message: string) => new CrewFailure({ code: "invalid_request", message });

const CrewGroupSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  owner: Schema.NullOr(Schema.String),
  status: Schema.Literals(["todo", "in_progress", "blocked", "done"]),
  note: Schema.optional(Schema.String),
});

const decodeGroups = Schema.decodeUnknownSync(Schema.Array(CrewGroupSchema));
const decodeTimeline = Schema.decodeUnknownSync(Schema.Array(CrewTimelineEntry));
const decodeMembers = Schema.decodeUnknownSync(Schema.Array(CrewMcpMemberSpec));
const decodeTarget = Schema.decodeUnknownSync(CrewMcpTarget);

const crewIdOfCaller = Effect.fn("CrewMcp.crewIdOfCaller")(function* (
  caller: CrewService.CrewCaller,
) {
  if (caller.kind === "coordinator" || caller.kind === "member") {
    return caller.crewId;
  }
  return yield* new CrewFailure({
    code: "not_member",
    message: "你尚未加入任何 Crew。",
  });
});

const dispatch = Effect.fn("CrewMcp.dispatch")(function* (input: CrewMcpInput) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* new CrewFailure({ code: "not_member", message: "crew 需要线程身份。" });
  }
  const crew = yield* CrewService.CrewService;
  const caller = crew.resolveCaller(thread.threadId);

  switch (input.action) {
    case "init": {
      if (input.title === undefined) return yield* invalid("缺少 title。");
      const created = yield* crew.init({
        caller,
        title: input.title,
        ...(input.goal === undefined ? {} : { goal: input.goal }),
        ...(input.budget === undefined ? {} : { budget: input.budget }),
      });
      return {
        action: "init",
        summary: `已创建 Crew「${created.title}」。`,
        crew: created,
      } satisfies CrewMcpResult;
    }
    case "title": {
      if (input.title === undefined) return yield* invalid("缺少 title。");
      const crewId = yield* crewIdOfCaller(caller);
      const renamed = yield* crew.rename({ caller, crewId, title: input.title });
      return {
        action: "title",
        summary: `Crew 已重命名为「${renamed.title}」。`,
        crew: renamed,
      } satisfies CrewMcpResult;
    }
    case "overview_update": {
      const crewId = yield* crewIdOfCaller(caller);
      if (input.goal === undefined && input.groups === undefined && input.timeline === undefined) {
        return yield* invalid("至少提供 goal / groups / timeline 之一。");
      }
      const groups =
        input.groups === undefined
          ? undefined
          : yield* Effect.try({
              try: () => decodeGroups(input.groups) as ReadonlyArray<CrewGroup>,
              catch: () => invalid("groups 结构不合法。"),
            });
      const timeline =
        input.timeline === undefined
          ? undefined
          : yield* Effect.try({
              try: () => decodeTimeline(input.timeline) as ReadonlyArray<CrewTimelineEntry>,
              catch: () => invalid("timeline 结构不合法。"),
            });
      const overview = yield* crew.updateOverview({
        caller,
        crewId,
        ...(input.goal === undefined ? {} : { goalMarkdown: input.goal }),
        ...(groups === undefined ? {} : { groups }),
        ...(timeline === undefined ? {} : { timeline }),
      });
      return {
        action: "overview_update",
        summary: `总览已更新到 revision ${overview.revision}。`,
        overview,
      } satisfies CrewMcpResult;
    }
    case "add": {
      if (input.members === undefined || input.members.length === 0) {
        return yield* invalid("缺少 members。");
      }
      const crewId = yield* crewIdOfCaller(caller);
      const specs = yield* Effect.try({
        try: () => decodeMembers(input.members),
        catch: () => invalid("members 结构不合法。"),
      });
      const members = yield* crew.addMembers({ caller, crewId, members: specs });
      return {
        action: "add",
        summary: `已加入 ${members.length} 名成员。`,
        members,
      } satisfies CrewMcpResult;
    }
    case "post": {
      if (input.body === undefined) return yield* invalid("缺少 body。");
      const crewId = yield* crewIdOfCaller(caller);
      const result = yield* crew.post({
        caller,
        crewId,
        body: input.body,
        mentions: (input.mentions ?? []) as ReadonlyArray<CrewMention>,
      });
      return {
        action: "post",
        summary: `已发帖 seq ${result.message.seq}。`,
        messages: [result.message],
        wakes: result.wakes,
      } satisfies CrewMcpResult;
    }
    case "board_read": {
      const crewId = yield* crewIdOfCaller(caller);
      const result = yield* crew.readBoard({
        caller,
        crewId,
        ...(input.afterSeq === undefined ? {} : { afterSeq: input.afterSeq }),
      });
      return {
        action: "board_read",
        summary: `读取 ${result.messages.length} 条板面消息。`,
        messages: result.messages,
        nextSeq: result.nextSeq,
      } satisfies CrewMcpResult;
    }
    case "status": {
      const crewId = yield* crewIdOfCaller(caller);
      const snapshot = yield* crew.get(crewId);
      return {
        action: "status",
        summary: `${snapshot.members.length} 名成员，剩余轮次 ${snapshot.crew.budget.maxTurns - snapshot.crew.totalTurnsUsed}。`,
        crew: snapshot.crew,
        members: snapshot.members,
      } satisfies CrewMcpResult;
    }
    case "model": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      if (input.target === undefined) return yield* invalid("缺少 target。");
      const crewId = yield* crewIdOfCaller(caller);
      const target = yield* Effect.try({
        try: () => decodeTarget(input.target),
        catch: () => invalid("target 结构不合法。"),
      });
      const member = yield* crew.switchModel({
        caller,
        crewId,
        memberName: input.name,
        target,
      });
      return {
        action: "model",
        summary: `成员 ${member.name} 的模型已切换为 ${member.providerInstanceId}/${member.model}。`,
        members: [member],
      } satisfies CrewMcpResult;
    }
    case "diff": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      const crewId = yield* crewIdOfCaller(caller);
      const diff = yield* crew.memberDiff({
        caller,
        crewId,
        memberName: input.name,
      });
      return {
        action: "diff",
        summary: `成员 ${diff.memberName} 有 ${diff.files.length} 个文件改动${
          diff.truncated ? "（补丁已截断）" : ""
        }。`,
        diff,
      } satisfies CrewMcpResult;
    }
    case "merge": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      if (input.mergeAction === undefined) return yield* invalid("缺少 mergeAction。");
      const crewId = yield* crewIdOfCaller(caller);
      const members = yield* crew.mergeControl({
        caller,
        crewId,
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
      } satisfies CrewMcpResult;
    }
    case "kill": {
      if (input.name === undefined) return yield* invalid("缺少 name。");
      const crewId = yield* crewIdOfCaller(caller);
      const members = yield* crew.killMember({
        caller,
        crewId,
        memberName: input.name,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      });
      return {
        action: "kill",
        summary: `已结束成员 ${input.name}。`,
        members,
      } satisfies CrewMcpResult;
    }
  }
});

export const layer = McpToolAccess.toLayer(CrewToolkit, {
  crew: McpToolAccess.actsAsCaller(dispatch),
});
