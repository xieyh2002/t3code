import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import { CrewMcpMemberSpec, CrewMcpTarget } from "./mcp.ts";
import { ProjectId, ThreadId } from "../baseSchemas.ts";
import {
  Crew,
  CrewFailure,
  CrewId,
  CrewGroup,
  CrewMember,
  CrewMessage,
  CrewOverview,
  CrewSnapshot,
  CrewStreamEvent,
  CrewTimelineEntry,
} from "./types.ts";

export const CREW_WS_METHODS = {
  list: "crew.list",
  get: "crew.get",
  create: "crew.create",
  add: "crew.add",
  dispatch: "crew.dispatch",
  post: "crew.post",
  overview: "crew.overview",
  stop: "crew.stop",
  kill: "crew.kill",
  model: "crew.model",
  merge: "crew.merge",
  subscribe: "crew.subscribe",
} as const;

const CrewRpcError = Schema.Union([CrewFailure, EnvironmentAuthorizationError]);

const CrewIdInput = Schema.Struct({
  crewId: Schema.String,
});

const CrewDelivery = Schema.Literals(["started", "queued", "steered", "restarted"]);

const WsCrewListRpc = Rpc.make(CREW_WS_METHODS.list, {
  payload: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    parentThreadId: Schema.optional(ThreadId),
  }),
  success: Schema.Array(Crew),
  error: CrewRpcError,
});

const WsCrewGetRpc = Rpc.make(CREW_WS_METHODS.get, {
  payload: CrewIdInput,
  success: CrewSnapshot,
  error: CrewRpcError,
});

const WsCrewCreateRpc = Rpc.make(CREW_WS_METHODS.create, {
  payload: Schema.Struct({
    parentThreadId: ThreadId,
    title: Schema.String,
    budget: Schema.optional(
      Schema.Struct({
        maxTurns: Schema.optional(Schema.Number),
        pairPingPong: Schema.optional(Schema.Number),
        maxMembers: Schema.optional(Schema.Number),
      }),
    ),
  }),
  success: CrewSnapshot,
  error: CrewRpcError,
});

const WsCrewAddRpc = Rpc.make(CREW_WS_METHODS.add, {
  payload: Schema.Struct({
    crewId: CrewId,
    members: Schema.NonEmptyArray(CrewMcpMemberSpec),
  }),
  success: Schema.Struct({ members: Schema.Array(CrewMember) }),
  error: CrewRpcError,
});

const WsCrewDispatchRpc = Rpc.make(CREW_WS_METHODS.dispatch, {
  payload: Schema.Struct({
    crewId: Schema.String,
    memberName: Schema.String,
    text: Schema.String,
    mode: Schema.Literals(["queue", "steer"]),
  }),
  success: Schema.Struct({
    message: CrewMessage,
    delivery: CrewDelivery,
  }),
  error: CrewRpcError,
});

const WsCrewPostRpc = Rpc.make(CREW_WS_METHODS.post, {
  payload: Schema.Struct({
    crewId: Schema.String,
    body: Schema.String,
    mentions: Schema.optional(Schema.Array(Schema.String)),
  }),
  success: Schema.Struct({
    message: CrewMessage,
    wakes: Schema.Array(Schema.Struct({ memberName: Schema.String, delivery: CrewDelivery })),
  }),
  error: CrewRpcError,
});

const WsCrewOverviewRpc = Rpc.make(CREW_WS_METHODS.overview, {
  payload: Schema.Struct({
    crewId: Schema.String,
    goalMarkdown: Schema.optional(Schema.String),
    groups: Schema.optional(Schema.Array(CrewGroup)),
    timeline: Schema.optional(Schema.Array(CrewTimelineEntry)),
  }),
  success: CrewOverview,
  error: CrewRpcError,
});

const WsCrewStopRpc = Rpc.make(CREW_WS_METHODS.stop, {
  payload: Schema.Struct({
    crewId: Schema.String,
    action: Schema.Literals(["pause", "resume"]),
  }),
  success: Crew,
  error: CrewRpcError,
});

const WsCrewKillRpc = Rpc.make(CREW_WS_METHODS.kill, {
  payload: Schema.Struct({
    crewId: Schema.String,
    memberName: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({
    crew: Crew,
    members: Schema.Array(CrewMember),
  }),
  error: CrewRpcError,
});

const WsCrewModelRpc = Rpc.make(CREW_WS_METHODS.model, {
  payload: Schema.Struct({
    crewId: Schema.String,
    memberName: Schema.String,
    target: CrewMcpTarget,
  }),
  success: CrewMember,
  error: CrewRpcError,
});

const WsCrewMergeRpc = Rpc.make(CREW_WS_METHODS.merge, {
  payload: Schema.Struct({
    crewId: Schema.String,
    memberName: Schema.String,
    action: Schema.Literals(["begin", "done", "abort"]),
  }),
  success: Schema.Struct({ members: Schema.Array(CrewMember) }),
  error: CrewRpcError,
});

const WsCrewSubscribeRpc = Rpc.make(CREW_WS_METHODS.subscribe, {
  payload: CrewIdInput,
  success: CrewStreamEvent,
  error: CrewRpcError,
  stream: true,
});

export const CREW_WS_RPCS = [
  WsCrewListRpc,
  WsCrewGetRpc,
  WsCrewCreateRpc,
  WsCrewAddRpc,
  WsCrewDispatchRpc,
  WsCrewPostRpc,
  WsCrewOverviewRpc,
  WsCrewStopRpc,
  WsCrewKillRpc,
  WsCrewModelRpc,
  WsCrewMergeRpc,
  WsCrewSubscribeRpc,
] as const;

export const CREW_WS_REQUIRED_SCOPES = {
  [CREW_WS_METHODS.list]: AuthOrchestrationReadScope,
  [CREW_WS_METHODS.get]: AuthOrchestrationReadScope,
  [CREW_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [CREW_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.add]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.kill]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.model]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.merge]: AuthOrchestrationOperateScope,
} as const;

/** 客户端增量执法：只登记变更类方法。 */
export const CREW_CLIENT_GUARDED_RPC_SCOPES = {
  [CREW_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.add]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.kill]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.model]: AuthOrchestrationOperateScope,
  [CREW_WS_METHODS.merge]: AuthOrchestrationOperateScope,
} as const;

export const CREW_RPC_AGGREGATES = {
  [CREW_WS_METHODS.list]: "crew",
  [CREW_WS_METHODS.get]: "crew",
  [CREW_WS_METHODS.create]: "crew",
  [CREW_WS_METHODS.add]: "crew",
  [CREW_WS_METHODS.dispatch]: "crew",
  [CREW_WS_METHODS.post]: "crew",
  [CREW_WS_METHODS.overview]: "crew",
  [CREW_WS_METHODS.stop]: "crew",
  [CREW_WS_METHODS.kill]: "crew",
  [CREW_WS_METHODS.model]: "crew",
  [CREW_WS_METHODS.merge]: "crew",
  [CREW_WS_METHODS.subscribe]: "crew",
} as const;
