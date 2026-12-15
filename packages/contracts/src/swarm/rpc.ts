import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import { SwarmMcpMemberSpec, SwarmMcpTarget } from "./mcp.ts";
import { ProjectId, ThreadId } from "../baseSchemas.ts";
import {
  Swarm,
  SwarmFailure,
  SwarmId,
  SwarmGroup,
  SwarmMember,
  SwarmMessage,
  SwarmOverview,
  SwarmSnapshot,
  SwarmStreamEvent,
  SwarmTimelineEntry,
} from "./types.ts";

export const SWARM_WS_METHODS = {
  list: "swarm.list",
  get: "swarm.get",
  create: "swarm.create",
  add: "swarm.add",
  dispatch: "swarm.dispatch",
  post: "swarm.post",
  overview: "swarm.overview",
  stop: "swarm.stop",
  kill: "swarm.kill",
  model: "swarm.model",
  merge: "swarm.merge",
  subscribe: "swarm.subscribe",
} as const;

const SwarmRpcError = Schema.Union([SwarmFailure, EnvironmentAuthorizationError]);

const SwarmIdInput = Schema.Struct({
  swarmId: Schema.String,
});

const SwarmDelivery = Schema.Literals(["started", "queued", "steered", "restarted"]);

const WsSwarmListRpc = Rpc.make(SWARM_WS_METHODS.list, {
  payload: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    parentThreadId: Schema.optional(ThreadId),
  }),
  success: Schema.Array(Swarm),
  error: SwarmRpcError,
});

const WsSwarmGetRpc = Rpc.make(SWARM_WS_METHODS.get, {
  payload: SwarmIdInput,
  success: SwarmSnapshot,
  error: SwarmRpcError,
});

const WsSwarmCreateRpc = Rpc.make(SWARM_WS_METHODS.create, {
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
  success: SwarmSnapshot,
  error: SwarmRpcError,
});

const WsSwarmAddRpc = Rpc.make(SWARM_WS_METHODS.add, {
  payload: Schema.Struct({
    swarmId: SwarmId,
    members: Schema.NonEmptyArray(SwarmMcpMemberSpec),
  }),
  success: Schema.Struct({ members: Schema.Array(SwarmMember) }),
  error: SwarmRpcError,
});

const WsSwarmDispatchRpc = Rpc.make(SWARM_WS_METHODS.dispatch, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    memberName: Schema.String,
    text: Schema.String,
    mode: Schema.Literals(["queue", "steer"]),
  }),
  success: Schema.Struct({
    message: SwarmMessage,
    delivery: SwarmDelivery,
  }),
  error: SwarmRpcError,
});

const WsSwarmPostRpc = Rpc.make(SWARM_WS_METHODS.post, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    body: Schema.String,
    mentions: Schema.optional(Schema.Array(Schema.String)),
  }),
  success: Schema.Struct({
    message: SwarmMessage,
    wakes: Schema.Array(Schema.Struct({ memberName: Schema.String, delivery: SwarmDelivery })),
  }),
  error: SwarmRpcError,
});

const WsSwarmOverviewRpc = Rpc.make(SWARM_WS_METHODS.overview, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    goalMarkdown: Schema.optional(Schema.String),
    groups: Schema.optional(Schema.Array(SwarmGroup)),
    timeline: Schema.optional(Schema.Array(SwarmTimelineEntry)),
  }),
  success: SwarmOverview,
  error: SwarmRpcError,
});

const WsSwarmStopRpc = Rpc.make(SWARM_WS_METHODS.stop, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    action: Schema.Literals(["pause", "resume"]),
  }),
  success: Swarm,
  error: SwarmRpcError,
});

const WsSwarmKillRpc = Rpc.make(SWARM_WS_METHODS.kill, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    memberName: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({
    swarm: Swarm,
    members: Schema.Array(SwarmMember),
  }),
  error: SwarmRpcError,
});

const WsSwarmModelRpc = Rpc.make(SWARM_WS_METHODS.model, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    memberName: Schema.String,
    target: SwarmMcpTarget,
  }),
  success: SwarmMember,
  error: SwarmRpcError,
});

const WsSwarmMergeRpc = Rpc.make(SWARM_WS_METHODS.merge, {
  payload: Schema.Struct({
    swarmId: Schema.String,
    memberName: Schema.String,
    action: Schema.Literals(["begin", "done", "abort"]),
  }),
  success: Schema.Struct({ members: Schema.Array(SwarmMember) }),
  error: SwarmRpcError,
});

const WsSwarmSubscribeRpc = Rpc.make(SWARM_WS_METHODS.subscribe, {
  payload: SwarmIdInput,
  success: SwarmStreamEvent,
  error: SwarmRpcError,
  stream: true,
});

export const SWARM_WS_RPCS = [
  WsSwarmListRpc,
  WsSwarmGetRpc,
  WsSwarmCreateRpc,
  WsSwarmAddRpc,
  WsSwarmDispatchRpc,
  WsSwarmPostRpc,
  WsSwarmOverviewRpc,
  WsSwarmStopRpc,
  WsSwarmKillRpc,
  WsSwarmModelRpc,
  WsSwarmMergeRpc,
  WsSwarmSubscribeRpc,
] as const;

export const SWARM_WS_REQUIRED_SCOPES = {
  [SWARM_WS_METHODS.list]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.get]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [SWARM_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.add]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.kill]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.model]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.merge]: AuthOrchestrationOperateScope,
} as const;

/** 客户端增量执法：只登记变更类方法。 */
export const SWARM_CLIENT_GUARDED_RPC_SCOPES = {
  [SWARM_WS_METHODS.create]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.add]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.dispatch]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.post]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.overview]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.stop]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.kill]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.model]: AuthOrchestrationOperateScope,
  [SWARM_WS_METHODS.merge]: AuthOrchestrationOperateScope,
} as const;

export const SWARM_RPC_AGGREGATES = {
  [SWARM_WS_METHODS.list]: "swarm",
  [SWARM_WS_METHODS.get]: "swarm",
  [SWARM_WS_METHODS.create]: "swarm",
  [SWARM_WS_METHODS.add]: "swarm",
  [SWARM_WS_METHODS.dispatch]: "swarm",
  [SWARM_WS_METHODS.post]: "swarm",
  [SWARM_WS_METHODS.overview]: "swarm",
  [SWARM_WS_METHODS.stop]: "swarm",
  [SWARM_WS_METHODS.kill]: "swarm",
  [SWARM_WS_METHODS.model]: "swarm",
  [SWARM_WS_METHODS.merge]: "swarm",
  [SWARM_WS_METHODS.subscribe]: "swarm",
} as const;
