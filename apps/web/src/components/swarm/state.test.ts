import { SwarmId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { member, message, snapshot, swarmId, threadRef } from "./swarm.test-fixtures";
import { mentionAtCaret, mentionChoices, messageSegments, parseMentions } from "./mentions";
import { awaitingSnapshot, currentSwarm, reduceSwarmEvent, unsupportedSwarm } from "./state";

const apply = (state: typeof awaitingSnapshot, event: Parameters<typeof reduceSwarmEvent>[1]) =>
  reduceSwarmEvent(state, event, threadRef.threadId, swarmId);

describe("Swarm live projection", () => {
  it("订阅接口缺失兼容直接缺陷和 RPC 封装，忽略其他方法", () => {
    const defect = new Error("Unknown request tag: swarm.subscribe");
    const wrapped = new RpcClientError.RpcClientError({
      reason: new RpcClientError.RpcClientDefect({ message: "decode", cause: defect }),
    });
    expect(unsupportedSwarm(Cause.die(defect), "swarm.subscribe")).toBe(true);
    expect(unsupportedSwarm(Cause.fail(wrapped), "swarm.subscribe")).toBe(true);
    expect(unsupportedSwarm(Cause.fail(wrapped), "swarm.add")).toBe(false);
  });
  it("isolates foreign events and detects a sequence gap before accepting a replacement snapshot", () => {
    const start = apply(awaitingSnapshot, { type: "snapshot", snapshot });
    const otherId = SwarmId.make("other-swarm");
    const foreign = apply(start, {
      type: "overview.updated",
      swarmId: otherId,
      overview: { ...snapshot.overview, revision: 9 },
    });
    expect(foreign).toBe(start);
    expect(apply(start, { type: "member.updated", member: { ...member, swarmId: otherId } })).toBe(
      start,
    );
    expect(apply(start, { type: "overview.updated", swarmId, overview: snapshot.overview })).toBe(
      start,
    );
    const next = apply(start, { type: "message.appended", message: message(1) });
    expect(apply(next, { type: "message.appended", message: message(1) })).toBe(next);
    const gap = apply(next, { type: "message.appended", message: message(3) });
    expect(gap.desynced).toBe(true);
    expect(gap.snapshot?.nextSeq).toBe(2);
    const replayed = apply(gap, {
      type: "snapshot",
      snapshot: { ...snapshot, messages: [message(3), message(2), message(1)], nextSeq: 4 },
    });
    expect(replayed.snapshot?.messages.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(apply(replayed, { type: "message.appended", message: message(3) })).toBe(replayed);
    expect(
      apply(replayed, { type: "member.updated", member: { ...member, status: "waiting" } }).snapshot
        ?.members,
    ).toEqual([{ ...member, status: "waiting" }]);
  });

  it("prefers current groups without returning one owned by a different thread", () => {
    const old = snapshot.swarm;
    const terminal = {
      ...old,
      status: "completed" as const,
      updatedAt: DateTime.add(old.updatedAt, { seconds: 2 }),
    };
    expect(
      currentSwarm(
        [{ ...old, parentThreadId: ThreadId.make("other") }, terminal, old],
        threadRef.threadId,
      ),
    ).toBe(old);
  });
});

describe("Swarm mentions", () => {
  it("handles punctuation, edited targets, code, email and all without a duplicate delivery", () => {
    const choices = mentionChoices([member, { ...member, name: "retired", status: "killed" }]);
    const body = "reviewer@local.test，@builder。 @builder `@retired`\n~~~sh\n@retired\n~~~\n@all";
    expect(parseMentions(body, choices)).toEqual({ mentions: ["all"], unknown: undefined });
    expect(parseMentions("，@retired。", choices).unknown).toBe("retired");
    expect(parseMentions("reviewer@local.test; `@builder`", choices).mentions).toEqual([]);
    expect(mentionAtCaret("，@builder。", 5)).toEqual({ from: 1, to: 9, prefix: "bui" });
    expect(
      messageSegments("@builder @all", ["all"])
        .filter((segment) => segment.mention)
        .map((segment) => segment.text),
    ).toEqual(["@all"]);
  });
});
